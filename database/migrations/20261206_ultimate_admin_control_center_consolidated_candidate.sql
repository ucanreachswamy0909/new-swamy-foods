-- ============================================================================
-- SWAMY FOODS — ULTIMATE ADMIN CONTROL CENTER
-- REVIEWED MIGRATION CANDIDATE (SEPARATE FROM ORIGINAL CONSOLIDATED FILE)
-- File: database/migrations/20261206_ultimate_admin_control_center_consolidated_candidate.sql
-- Base: database/migrations/20261206_ultimate_admin_control_center_consolidated.sql (unmodified)
-- ============================================================================
-- STATUS: REVIEWED CANDIDATE — REQUIRES FULL STAGING DRY-RUN BEFORE PRODUCTION.
-- DO NOT CLAIM PRODUCTION READINESS UNTIL EXECUTED & VERIFIED ON STAGING.
--
-- PURPOSE:
--   Safely brings the live 12-table Swamy Foods Supabase database up to the
--   complete schema required by all 16 Admin Control Center pages, Seller
--   Portal, Referral Wallet, Homepage CMS, Halwa Charithra Book, Live Shipping,
--   Refunds, Coupons/Offers, KYC Storage, and Order Escalation workflows.
--
-- REMEDIATIONS APPLIED IN THIS CANDIDATE (OVER ORIGINAL 20261206):
--   1. [FIX] Partial Unique Index ON CONFLICT (Section 9): changed
--      ON CONFLICT (slug) DO NOTHING to ON CONFLICT (slug) WHERE slug IS NOT NULL DO NOTHING
--      so it matches categories_slug_unique_idx (and any non-partial unique index)
--      without failing with PostgreSQL error 42P10.
--   2. [FIX] Privilege-Safe Storage & Publication Operations (Sections 12 & 13):
--      guarded storage.buckets upsert, DROP POLICY ... ON storage.objects,
--      and ALTER PUBLICATION supabase_realtime with existence checks and
--      EXCEPTION WHEN insufficient_privilege subtransactions so role ownership
--      differences (supabase_storage_admin vs postgres) never abort the migration.
--   3. [FIX] Full-Script Atomic Transaction Envelope (Sections 0-20): wrapped the
--      entire forward migration in a single BEGIN; ... COMMIT; (removing nested
--      Section 20 BEGIN; and redundant mid-transaction NOTIFY) so no error
--      can leave Sections 1-19 partially committed.
--   4. [FIX] Preserve Production public.sf_shipping_settings (Section 5): removed
--      the unconditional UPDATE public.sf_shipping_settings so existing Production
--      values are never overwritten; fresh installs still receive loss-prevention
--      defaults via Section 2 / Section 11 INSERT ... ON CONFLICT (id) DO NOTHING.
--   5. [FIX] Legacy Column & Constraint Prerequisite Guards (Sections 0, 1, 7, 18):
--      added fail-fast Section 0 role/table verification, guarded products.deleted_at
--      references dynamically, and replaced sf_coupons ON CONFLICT (code) with
--      constraint-independent IF NOT EXISTS seeding.
--   6. [FIX] Least-Privilege Grants on All 5 Identified Tables (Sections 9, 12, 13, 18, 20.6):
--      explicitly revoked ALL from PUBLIC, anon, authenticated before granting
--      SELECT to authenticated and scoped DML to service_role on:
--      sf_partners, sf_partner_settlements, sf_seller_price_submissions,
--      sf_partner_order_alerts, and sf_partner_documents.
--
-- PRECONDITIONS:
--   1. Take a full Supabase database backup / Point-in-Time snapshot FIRST.
--   2. Test end-to-end (including idempotency re-run + verify.sql) on a Staging clone.
--   3. Existing 12 production tables MUST already exist and are NEVER dropped or wiped.
--   4. Execute ONLY after explicit Production Admin review and approval.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- SECTION 0 — Fail-Fast Prerequisite & Environment Verification Guard
--             Verifies required Supabase roles and core pre-existing tables
--             before any DDL executes. Fails fast inside the atomic transaction
--             if accidentally run against an empty or wrong database.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing_roles text[];
  v_missing_core_tables text[];
  v_has_products_deleted_at boolean;
BEGIN
  SELECT COALESCE(array_agg(r ORDER BY r), ARRAY[]::text[])
  INTO v_missing_roles
  FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r);

  IF COALESCE(array_length(v_missing_roles, 1), 0) > 0 THEN
    RAISE EXCEPTION '[SECTION 0 PREFLIGHT] Missing required Supabase roles: %. Aborting migration cleanly.',
      array_to_string(v_missing_roles, ', ');
  END IF;

  SELECT COALESCE(array_agg(t ORDER BY t), ARRAY[]::text[])
  INTO v_missing_core_tables
  FROM unnest(ARRAY[
    'orders',
    'products',
    'categories',
    'sf_profiles',
    'sf_coupons',
    'sf_audit_events',
    'sf_product_events',
    'sf_product_reviews'
  ]) AS t
  WHERE to_regclass(format('public.%I', t)) IS NULL;

  IF COALESCE(array_length(v_missing_core_tables, 1), 0) > 0 THEN
    RAISE EXCEPTION '[SECTION 0 PREFLIGHT] Missing required pre-existing core tables in public schema: %. Confirm you are targeting the intended Swamy Foods database.',
      array_to_string(v_missing_core_tables, ', ');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'deleted_at'
  ) INTO v_has_products_deleted_at;

  IF NOT v_has_products_deleted_at THEN
    RAISE NOTICE '[SECTION 0 PREFLIGHT] Column public.products.deleted_at not present; candidate DDL guards will adapt safely without failing.';
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- SECTION 1 — Dynamic Categories & Seller Category Access (20261023)
-- ----------------------------------------------------------------------------
-- Swamy Foods: additive dynamic-category foundation.
-- Review against the live schema before execution. This migration is intentionally NOT run automatically.
-- It preserves existing products/orders and never drops a table or column.

create extension if not exists pgcrypto;

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text,
  description text,
  image_url text,
  parent_id text,
  is_published boolean not null default true,
  is_active boolean not null default true,
  show_on_homepage boolean not null default true,
  is_featured boolean not null default false,
  display_order integer not null default 100,
  seller_access_mode text not null default 'all' check (seller_access_mode in ('all', 'selected')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Add missing columns if the project already has a categories table.
-- Existing columns and data are retained.
alter table public.categories add column if not exists id uuid default gen_random_uuid();
alter table public.categories add column if not exists name text;
alter table public.categories add column if not exists slug text;
alter table public.categories add column if not exists description text;
alter table public.categories add column if not exists image_url text;
alter table public.categories add column if not exists parent_id text;
alter table public.categories add column if not exists is_published boolean default true;
alter table public.categories add column if not exists is_active boolean default true;
alter table public.categories add column if not exists show_on_homepage boolean default true;
alter table public.categories add column if not exists is_featured boolean default false;
alter table public.categories add column if not exists display_order integer default 100;
alter table public.categories add column if not exists seller_access_mode text default 'all';
alter table public.categories add column if not exists created_by uuid;
alter table public.categories add column if not exists created_at timestamptz default now();
alter table public.categories add column if not exists updated_at timestamptz default now();

-- Backfill missing names from common legacy fields without requiring those fields to exist.
update public.categories c
set name = coalesce(
  nullif(btrim(c.name), ''),
  nullif(btrim(to_jsonb(c)->>'category_name'), ''),
  nullif(btrim(to_jsonb(c)->>'title'), ''),
  'Category ' || left(coalesce(to_jsonb(c)->>'id', 'legacy'), 8)
)
where c.name is null or btrim(c.name) = '';

update public.categories c
set slug = trim(both '-' from regexp_replace(lower(coalesce(nullif(btrim(c.slug), ''), c.name)), '[^a-z0-9]+', '-', 'g'))
where c.slug is null or btrim(c.slug) = '';

-- Make duplicate legacy slugs unique deterministically before creating the unique index.
with duplicates as (
  select id, slug, row_number() over (partition by slug order by id::text) as rn
  from public.categories
  where slug is not null
), updates as (
  select id, slug || '-' || rn::text as replacement_slug
  from duplicates
  where rn > 1
)
update public.categories c
set slug = u.replacement_slug
from updates u
where c.id::text = u.id::text;

update public.categories set is_published = true where is_published is null;
update public.categories set is_active = true where is_active is null;
update public.categories set show_on_homepage = true where show_on_homepage is null;
update public.categories set is_featured = false where is_featured is null;
update public.categories set display_order = 100 where display_order is null;
update public.categories set seller_access_mode = 'all' where seller_access_mode is null or seller_access_mode not in ('all', 'selected');
update public.categories set created_at = now() where created_at is null;
update public.categories set updated_at = now() where updated_at is null;

create unique index if not exists categories_slug_unique_idx on public.categories (slug) where slug is not null;
create index if not exists categories_storefront_idx on public.categories (is_active, is_published, show_on_homepage, display_order);

-- Additive seed: ensure every existing product category (and default Halwa) is present
-- in public.categories without overwriting or duplicating existing category rows.
do $$
declare
  v_cat text;
  v_slug text;
  v_order integer := 10;
  v_has_category_col boolean := false;
  v_has_deleted_at_col boolean := false;
  v_products_query text;
begin
  if to_regclass('public.products') is not null then
    select exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'products' and column_name = 'category'
    ) into v_has_category_col;

    select exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'products' and column_name = 'deleted_at'
    ) into v_has_deleted_at_col;

    if v_has_category_col then
      v_products_query := 'select distinct btrim(category) as cat_name from public.products where category is not null and btrim(category) <> ''''';
      if v_has_deleted_at_col then
        v_products_query := v_products_query || ' and deleted_at is null';
      end if;
      v_products_query := v_products_query || ' order by 1';

      for v_cat in execute v_products_query
      loop
      v_slug := trim(both '-' from regexp_replace(lower(v_cat), '[^a-z0-9]+', '-', 'g'));
      if v_slug <> '' and not exists (
        select 1 from public.categories existing where lower(existing.slug) = v_slug
      ) then
        insert into public.categories (
          name,
          slug,
          is_published,
          is_active,
          show_on_homepage,
          is_featured,
          display_order,
          seller_access_mode
        )
        values (
          v_cat,
          v_slug,
          true,
          true,
          true,
          v_slug = 'halwa',
          v_order,
          'all'
        );
        v_order := v_order + 10;
      end if;
      end loop;
    else
      raise notice '[SECTION 1] Column public.products.category not found; skipping product-derived category seed.';
    end if;
  end if;

  -- [PHASE A SEED GUARD] Seed fallback 'Halwa' category ONLY if public.categories is completely empty
  -- so existing Production category catalogs (e.g. 'madugula-halwa') never receive a duplicate visible category.
  if not exists (select 1 from public.categories) then
    insert into public.categories (
      name,
      slug,
      description,
      is_published,
      is_active,
      show_on_homepage,
      is_featured,
      display_order,
      seller_access_mode
    )
    values (
      'Halwa',
      'halwa',
      'Authentic traditional Madugula Halwa crafted in small batches.',
      true,
      true,
      true,
      true,
      1,
      'all'
    );
  end if;
end $$;

-- Category assignment is keyed by slug to avoid assuming the legacy categories.id type.
create table if not exists public.sf_category_seller_access (
  id uuid primary key default gen_random_uuid(),
  category_slug text not null,
  seller_user_id uuid not null references auth.users(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (category_slug, seller_user_id)
);
create index if not exists sf_category_seller_access_seller_idx on public.sf_category_seller_access (seller_user_id, category_slug);

alter table public.categories enable row level security;
alter table public.sf_category_seller_access enable row level security;

drop policy if exists categories_public_read_published on public.categories;
create policy categories_public_read_published on public.categories
  for select to anon, authenticated
  using (is_active = true and is_published = true);

drop policy if exists categories_admin_insert on public.categories;
create policy categories_admin_insert on public.categories
  for insert to authenticated
  with check (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true));

drop policy if exists categories_admin_update on public.categories;
create policy categories_admin_update on public.categories
  for update to authenticated
  using (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true))
  with check (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true));

-- Category deletion is intentionally not granted by this migration; hide or disable instead.
drop policy if exists categories_admin_delete on public.categories;

drop policy if exists sf_category_access_select_own_or_admin on public.sf_category_seller_access;
create policy sf_category_access_select_own_or_admin on public.sf_category_seller_access
  for select to authenticated
  using (
    seller_user_id = auth.uid()
    or exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true)
  );

drop policy if exists sf_category_access_admin_write on public.sf_category_seller_access;
create policy sf_category_access_admin_write on public.sf_category_seller_access
  for all to authenticated
  using (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true))
  with check (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true));

-- No product rows or historical orders are modified by this migration.

-- ----------------------------------------------------------------------------
-- SECTION 2 — Shipping Settings, Zones, Weight Slabs & Customer Addresses (20261118 base tables)
-- ----------------------------------------------------------------------------
-- Swamy Foods: Location-based & Weight-based Shipping Charges Migration
-- Additive and idempotent. Review against your live Supabase schema before executing.
-- Preserves all existing products, categories, coupons, and historical orders.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Global Shipping Settings (singleton keyed by id = 'default')
-- ---------------------------------------------------------------------------
create table if not exists public.sf_shipping_settings (
  id text primary key default 'default',
  pickup_pincode text not null default '531027',
  packaging_weight_grams integer not null default 100 check (packaging_weight_grams >= 0),
  gift_packaging_extra_grams integer not null default 150 check (gift_packaging_extra_grams >= 0),
  gift_packaging_charge numeric not null default 0 check (gift_packaging_charge >= 0),
  free_shipping_threshold numeric check (free_shipping_threshold is null or free_shipping_threshold >= 0),
  free_shipping_applies_to_discounted boolean not null default true,
  default_product_weight_grams integer not null default 500 check (default_product_weight_grams > 0),
  serviceability_mode text not null default 'all_indian_pincodes'
    check (serviceability_mode in ('all_indian_pincodes', 'zone_whitelist', 'whitelist_only', 'blacklist_excluded')),
  serviceable_pincodes text[] not null default '{}',
  blocked_pincodes text[] not null default '{}',
  use_verified_courier_api boolean not null default true,
  courier_provider text not null default 'shiprocket'
    check (courier_provider in ('rate_table', 'shiprocket')),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.sf_shipping_settings (
  id,
  pickup_pincode,
  packaging_weight_grams,
  gift_packaging_extra_grams,
  gift_packaging_charge,
  free_shipping_threshold,
  free_shipping_applies_to_discounted,
  default_product_weight_grams,
  serviceability_mode,
  use_verified_courier_api,
  courier_provider
)
values (
  'default',
  '531027',
  100,
  150,
  0,
  null,
  true,
  500,
  'all_indian_pincodes',
  true,
  'shiprocket'
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Delivery Zones
-- ---------------------------------------------------------------------------
create table if not exists public.sf_shipping_zones (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text,
  pincode_prefixes text[] not null default '{}',
  exact_pincodes text[] not null default '{}',
  is_serviceable boolean not null default true,
  estimated_days text,
  priority integer not null default 100,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists sf_shipping_zones_active_idx
  on public.sf_shipping_zones (is_active, priority);

insert into public.sf_shipping_zones (
  code,
  name,
  description,
  pincode_prefixes,
  exact_pincodes,
  is_serviceable,
  estimated_days,
  priority,
  is_default,
  is_active
)
values
  (
    'local',
    'Local (Madugula & Visakhapatnam)',
    'Pickup origin Madugula (531027) and Visakhapatnam region',
    array['531', '530'],
    array['531027'],
    true,
    '1-2 business days',
    10,
    false,
    true
  ),
  (
    'ap_ts',
    'Andhra Pradesh & Telangana',
    'Regional delivery across AP and Telangana PIN codes',
    array['50', '51', '52', '53'],
    array[]::text[],
    true,
    '2-4 business days',
    20,
    false,
    true
  ),
  (
    'metro',
    'South & Metro Hubs',
    'Bengaluru, Chennai, Mumbai, Delhi, Kolkata, Pune & major hubs',
    array['11', '40', '41', '56', '60', '70'],
    array[]::text[],
    true,
    '3-5 business days',
    30,
    false,
    true
  ),
  (
    'remote',
    'Remote, Hills & Islands',
    'North-East states, Jammu & Kashmir, Ladakh, and Island territories',
    array['19', '744', '79'],
    array[]::text[],
    true,
    '5-8 business days',
    40,
    false,
    true
  ),
  (
    'national',
    'Rest of India',
    'Standard pan-India delivery zone',
    array[]::text[],
    array[]::text[],
    true,
    '4-6 business days',
    100,
    true,
    true
  )
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Weight-Based Shipping Rate Slabs
-- ---------------------------------------------------------------------------
create table if not exists public.sf_shipping_rate_slabs (
  id uuid primary key default gen_random_uuid(),
  zone_id uuid not null references public.sf_shipping_zones(id) on delete cascade,
  label text not null,
  min_weight_grams integer not null default 1 check (min_weight_grams >= 0),
  max_weight_grams integer check (max_weight_grams is null or max_weight_grams >= min_weight_grams),
  rate numeric not null check (rate >= 0),
  additional_per_kg_rate numeric not null default 0 check (additional_per_kg_rate >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (zone_id, min_weight_grams, max_weight_grams)
);

create index if not exists sf_shipping_slabs_zone_idx
  on public.sf_shipping_rate_slabs (zone_id, is_active, min_weight_grams);

-- Seed default slabs per zone if zone currently has no slabs
do $$
declare
  z record;
  base_500 numeric;
  base_1000 numeric;
  base_2000 numeric;
  base_5000 numeric;
  extra_kg numeric;
begin
  for z in select id, code from public.sf_shipping_zones loop
    if not exists (select 1 from public.sf_shipping_rate_slabs s where s.zone_id = z.id) then
      if z.code = 'local' then
        base_500 := 40; base_1000 := 60; base_2000 := 90; base_5000 := 150; extra_kg := 30;
      elsif z.code = 'ap_ts' then
        base_500 := 60; base_1000 := 90; base_2000 := 140; base_5000 := 220; extra_kg := 45;
      elsif z.code = 'metro' then
        base_500 := 80; base_1000 := 120; base_2000 := 180; base_5000 := 290; extra_kg := 60;
      elsif z.code = 'remote' then
        base_500 := 130; base_1000 := 190; base_2000 := 280; base_5000 := 450; extra_kg := 95;
      else
        base_500 := 90; base_1000 := 135; base_2000 := 210; base_5000 := 340; extra_kg := 70;
      end if;

      insert into public.sf_shipping_rate_slabs (zone_id, label, min_weight_grams, max_weight_grams, rate, additional_per_kg_rate, is_active)
      values
        (z.id, 'Up to 500 g', 1, 500, base_500, 0, true),
        (z.id, '501 g – 1 kg', 501, 1000, base_1000, 0, true),
        (z.id, '1.01 kg – 2 kg', 1001, 2000, base_2000, 0, true),
        (z.id, '2.01 kg – 5 kg', 2001, 5000, base_5000, 0, true),
        (z.id, 'Above 5 kg', 5001, null, base_5000, extra_kg, true);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Saved Customer Addresses
-- ---------------------------------------------------------------------------
create table if not exists public.sf_customer_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Home',
  customer_name text not null,
  customer_mobile text not null,
  address text not null,
  city text not null,
  state text not null,
  pincode text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists sf_customer_addresses_user_idx
  on public.sf_customer_addresses (user_id, is_default desc, updated_at desc);

-- ---------------------------------------------------------------------------
-- 5. Additive Shipping Columns on Orders Table
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists shipping_amount numeric not null default 0;
alter table public.orders add column if not exists product_weight_grams integer not null default 0;
alter table public.orders add column if not exists packaging_weight_grams integer not null default 0;
alter table public.orders add column if not exists total_weight_grams integer not null default 0;
alter table public.orders add column if not exists pickup_pincode text;
alter table public.orders add column if not exists destination_pincode text;
alter table public.orders add column if not exists shipping_zone text;
alter table public.orders add column if not exists shipping_details jsonb;

-- ---------------------------------------------------------------------------
-- 6. Row-Level Security Policies
-- ---------------------------------------------------------------------------
alter table public.sf_shipping_settings enable row level security;
alter table public.sf_shipping_zones enable row level security;
alter table public.sf_shipping_rate_slabs enable row level security;
alter table public.sf_customer_addresses enable row level security;

-- Shipping settings, zones, and slabs are read server-side via service_role and managed by admins only.
-- Remove anon/public read access so internal shipping configuration is not exposed directly over REST.
drop policy if exists sf_shipping_settings_public_read on public.sf_shipping_settings;

drop policy if exists sf_shipping_settings_admin_write on public.sf_shipping_settings;
create policy sf_shipping_settings_admin_write on public.sf_shipping_settings
  for all to authenticated
  using (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true))
  with check (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true));

drop policy if exists sf_shipping_zones_public_read on public.sf_shipping_zones;

drop policy if exists sf_shipping_zones_admin_write on public.sf_shipping_zones;
create policy sf_shipping_zones_admin_write on public.sf_shipping_zones
  for all to authenticated
  using (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true))
  with check (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true));

drop policy if exists sf_shipping_slabs_public_read on public.sf_shipping_rate_slabs;

drop policy if exists sf_shipping_slabs_admin_write on public.sf_shipping_rate_slabs;
create policy sf_shipping_slabs_admin_write on public.sf_shipping_rate_slabs
  for all to authenticated
  using (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true))
  with check (exists (select 1 from public.sf_profiles p where p.user_id = auth.uid() and p.role = 'admin' and p.is_active = true));

drop policy if exists sf_customer_addresses_own_all on public.sf_customer_addresses;
create policy sf_customer_addresses_own_all on public.sf_customer_addresses
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 7. Atomic Paid Order RPC with Server-Validated Shipping Details

-- ----------------------------------------------------------------------------
-- SECTION 3 — Multilingual i18n JSONB Translations (20261119)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS: GLOBAL MULTI-LANGUAGE (i18n) SUPPORT MIGRATION
-- Additive, idempotent migration for:
--   1. Customer/Partner/Admin cross-device language preference on sf_profiles
--   2. Structured multilingual product & category translations (JSONB)
--   3. Optional rich product detail fields (ingredients, packaging, shipping)
-- Safe to run on top of existing Swamy Foods schemas.
-- =============================================================================

-- 1. User preferred language on sf_profiles
alter table public.sf_profiles
  add column if not exists preferred_language text not null default 'en';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'sf_profiles_preferred_language_check'
  ) then
    alter table public.sf_profiles
      add constraint sf_profiles_preferred_language_check
      check (preferred_language in ('en', 'te', 'hi'));
  end if;
end $$;

-- 2. Structured product content translations & detail fields on products
alter table public.products
  add column if not exists sf_translations jsonb not null default '{}'::jsonb,
  add column if not exists sf_ingredients text,
  add column if not exists sf_product_info text,
  add column if not exists sf_packaging_details text,
  add column if not exists sf_shipping_info text;

-- 3. Structured category translations on categories
do $$
begin
  if to_regclass('public.categories') is not null then
    alter table public.categories
      add column if not exists sf_translations jsonb not null default '{}'::jsonb;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- SECTION 4 — Live Payments, Webhook Idempotency & Payment Intents (20261120 tables)
-- ----------------------------------------------------------------------------
-- Swamy Foods: Live Razorpay Payments, Webhook Reconciliation & Shipping Enhancements
-- Additive and idempotent. Review carefully before executing in Supabase SQL Editor.
-- Preserves all existing products, categories, coupons, shipping zones/slabs, and historical orders.
-- Prerequisite: database/migrations/20261118_shipping_delivery_charges.sql must be applied first.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Extend Global Shipping Settings (Additional Packaging Weight, Courier Fallback, COD Policy)
-- ---------------------------------------------------------------------------
alter table public.sf_shipping_settings
  add column if not exists additional_packaging_weight_grams integer not null default 0
    check (additional_packaging_weight_grams >= 0);

alter table public.sf_shipping_settings
  add column if not exists courier_fallback_to_rate_table boolean not null default false;

alter table public.sf_shipping_settings
  add column if not exists cod_enabled boolean not null default false;

alter table public.sf_shipping_settings
  add column if not exists cod_charge numeric not null default 0
    check (cod_charge >= 0);

-- ---------------------------------------------------------------------------
-- 2. Enforce Unique Paid Razorpay Payment ID on Orders (Race-Condition Protection)
-- ---------------------------------------------------------------------------
-- Prevents duplicate orders and duplicate stock deductions if browser callback
-- and Razorpay webhook arrive simultaneously for the same payment.
-- Checks pg_index first so Production databases that already have an existing
-- unique index on public.orders(razorpay_payment_id) (such as
-- orders_razorpay_payment_id_unique) do NOT get a redundant duplicate index.
do $$
declare
  v_has_unique_idx boolean := false;
begin
  select exists (
    select 1
    from pg_index ix
    join pg_class t on t.oid = ix.indrelid
    join pg_namespace ns on ns.oid = t.relnamespace
    join pg_attribute a on a.attrelid = t.oid and a.attnum = any(ix.indkey)
    where ns.nspname = 'public'
      and t.relname = 'orders'
      and ix.indisunique = true
      and ix.indnatts = 1
      and a.attname = 'razorpay_payment_id'
  ) into v_has_unique_idx;

  if not v_has_unique_idx then
    execute $idx$
      create unique index if not exists orders_razorpay_payment_id_unique_idx
        on public.orders (razorpay_payment_id)
        where razorpay_payment_id is not null and btrim(razorpay_payment_id) <> ''
    $idx$;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Webhook Event Deduplication & Audit Table (service_role only)
-- ---------------------------------------------------------------------------
create table if not exists public.sf_razorpay_webhook_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  event_type text not null,
  razorpay_order_id text,
  razorpay_payment_id text,
  status text not null default 'received'
    check (status in ('received', 'processed', 'duplicate', 'ignored', 'failed')),
  payload jsonb,
  error_message text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create index if not exists sf_razorpay_webhook_events_payment_idx
  on public.sf_razorpay_webhook_events (razorpay_payment_id, received_at desc);

alter table public.sf_razorpay_webhook_events enable row level security;

-- No anon/authenticated policies: strictly accessible via server-side service_role only.

-- ---------------------------------------------------------------------------
-- 4. Server-Verified Payment Intents Table for Webhook Reconciliation (service_role only)
-- ---------------------------------------------------------------------------
create table if not exists public.sf_payment_intents (
  razorpay_order_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  payment_mode text not null default 'test'
    check (payment_mode in ('live', 'test')),
  customer_name text not null,
  customer_mobile text not null,
  address text not null,
  city text not null,
  state text not null,
  pincode text not null,
  packaging_type text not null default 'standard',
  items jsonb not null,
  subtotal_amount numeric not null,
  discount_amount numeric not null default 0,
  coupon_code text,
  shipping_amount numeric not null default 0,
  packaging_charge numeric not null default 0,
  total_amount numeric not null,
  product_weight_grams integer not null default 0,
  packaging_weight_grams integer not null default 0,
  total_weight_grams integer not null default 0,
  pickup_pincode text,
  destination_pincode text,
  shipping_zone text,
  shipping_details jsonb,
  status text not null default 'created'
    check (status in ('created', 'completed', 'failed', 'expired')),
  razorpay_payment_id text,
  order_id text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists sf_payment_intents_user_idx
  on public.sf_payment_intents (user_id, created_at desc);

alter table public.sf_payment_intents enable row level security;

-- No anon/authenticated policies: strictly accessible via server-side service_role only.

-- ---------------------------------------------------------------------------
-- 5. Harden Atomic Paid Order RPC with Advisory Lock & Server-Side Verification
-- ---------------------------------------------------------------------------
-- Preserves exact 23-parameter signature and permissions from 20261118 migration.
-- Preserves all three legacy sf_record_paid_order_and_decrement_stock overloads untouched.
-- Adds:
--   - pg_advisory_xact_lock(hashtext(p_razorpay_payment_id)) for webhook/callback race safety
--   - Independent server-side coupon discount recalculation (never trusts client discount)
--   - Independent server-side product weight & single-counted packaging weight calculation

-- ----------------------------------------------------------------------------
-- SECTION 5 — Shiprocket Live Shipping Loss-Prevention Columns (20261121 columns)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS — Shiprocket Live Shipping Loss Prevention & Dimensions Migration
-- File: database/migrations/20261121_shiprocket_live_shipping_loss_prevention.sql
--
-- SAFE, ADDITIVE, IDEMPOTENT MIGRATION (non-destructive; preserves all orders,
-- products, customers, payment RPCs, and existing indexes).
--
-- What this migration does:
-- 1. Adds explicit `free_shipping_enabled` (DEFAULT false) to `sf_shipping_settings`
--    so automatic free shipping NEVER overrides real Shiprocket shipping charges
--    unless an authorized admin explicitly enables it.
-- 2. Disables silent rate-table fallback by default (`courier_fallback_to_rate_table`
--    DEFAULT false) so Shiprocket outages block payment cleanly with a retry prompt.
-- 3. Adds parcel dimension & volumetric weight settings (`default_package_length_cm`,
--    `default_package_breadth_cm`, `default_package_height_cm`, `volumetric_divisor`,
--    `require_dimensions_for_checkout`) to `sf_shipping_settings`.
-- 4. Adds optional per-product parcel dimensions (`sf_length_cm`, `sf_breadth_cm`,
--    `sf_height_cm`) to `products` for accurate volumetric weight calculations.
-- 5. Updates the `'default'` shipping settings row safely to turn OFF automatic
--    free shipping and silent rate-table fallback.
-- =============================================================================


-- 1. Extend public.sf_shipping_settings with loss-prevention & volumetric settings
ALTER TABLE IF EXISTS public.sf_shipping_settings
  ADD COLUMN IF NOT EXISTS free_shipping_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_package_length_cm NUMERIC(8, 2) CHECK (
    default_package_length_cm IS NULL OR (default_package_length_cm > 0 AND default_package_length_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS default_package_breadth_cm NUMERIC(8, 2) CHECK (
    default_package_breadth_cm IS NULL OR (default_package_breadth_cm > 0 AND default_package_breadth_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS default_package_height_cm NUMERIC(8, 2) CHECK (
    default_package_height_cm IS NULL OR (default_package_height_cm > 0 AND default_package_height_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS volumetric_divisor INTEGER NOT NULL DEFAULT 5000 CHECK (
    volumetric_divisor >= 1000 AND volumetric_divisor <= 10000
  ),
  ADD COLUMN IF NOT EXISTS require_dimensions_for_checkout BOOLEAN NOT NULL DEFAULT false;

-- 2. Ensure Shiprocket Live Only defaults on sf_shipping_settings
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sf_shipping_settings'
      AND column_name = 'courier_fallback_to_rate_table'
  ) THEN
    ALTER TABLE public.sf_shipping_settings
      ALTER COLUMN courier_fallback_to_rate_table SET DEFAULT false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sf_shipping_settings'
      AND column_name = 'use_verified_courier_api'
  ) THEN
    ALTER TABLE public.sf_shipping_settings
      ALTER COLUMN use_verified_courier_api SET DEFAULT true;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sf_shipping_settings'
      AND column_name = 'courier_provider'
  ) THEN
    ALTER TABLE public.sf_shipping_settings
      ALTER COLUMN courier_provider SET DEFAULT 'shiprocket';
  END IF;
END $$;

-- 3. [CANDIDATE FIX] Preserve existing Production public.sf_shipping_settings values.
--    * Brand-new installs already receive loss-prevention defaults via Section 2 / Section 11
--      (INSERT ... ON CONFLICT (id) DO NOTHING) and additive column defaults above:
--      use_verified_courier_api = true, courier_provider = 'shiprocket',
--      free_shipping_enabled = false, free_shipping_threshold = NULL,
--      courier_fallback_to_rate_table = false, cod_enabled = false.
--    * Existing Production rows are NEVER overwritten automatically (consistent with Section 20.3).
--    * Emits a non-mutating NOTICE if an existing default row diverges from loss-prevention defaults.
DO $$
DECLARE
  v_row record;
BEGIN
  IF to_regclass('public.sf_shipping_settings') IS NOT NULL THEN
    SELECT
      use_verified_courier_api,
      courier_provider,
      free_shipping_enabled,
      free_shipping_threshold,
      courier_fallback_to_rate_table,
      cod_enabled
    INTO v_row
    FROM public.sf_shipping_settings
    WHERE id = 'default'
    LIMIT 1;

    IF FOUND AND (
      v_row.use_verified_courier_api IS DISTINCT FROM true
      OR v_row.courier_provider IS DISTINCT FROM 'shiprocket'
      OR v_row.free_shipping_enabled IS DISTINCT FROM false
      OR v_row.courier_fallback_to_rate_table IS DISTINCT FROM false
      OR v_row.cod_enabled IS DISTINCT FROM false
    ) THEN
      RAISE NOTICE '[SECTION 5 PRESERVED] Existing public.sf_shipping_settings (id=default) kept untouched: use_verified_courier_api=%, courier_provider=%, free_shipping_enabled=%, free_shipping_threshold=%, courier_fallback_to_rate_table=%, cod_enabled=%. Update intentionally via Admin Settings if desired.',
        v_row.use_verified_courier_api,
        v_row.courier_provider,
        v_row.free_shipping_enabled,
        v_row.free_shipping_threshold,
        v_row.courier_fallback_to_rate_table,
        v_row.cod_enabled;
    END IF;
  END IF;
END $$;

-- 4. Remove public/anon read policies on internal shipping configuration tables (idempotent)
DROP POLICY IF EXISTS sf_shipping_settings_public_read ON public.sf_shipping_settings;
DROP POLICY IF EXISTS sf_shipping_zones_public_read ON public.sf_shipping_zones;
DROP POLICY IF EXISTS sf_shipping_slabs_public_read ON public.sf_shipping_rate_slabs;

-- 5. Add optional per-product parcel dimensions (cm) for volumetric weight support
ALTER TABLE IF EXISTS public.products
  ADD COLUMN IF NOT EXISTS sf_length_cm NUMERIC(8, 2) CHECK (
    sf_length_cm IS NULL OR (sf_length_cm > 0 AND sf_length_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS sf_breadth_cm NUMERIC(8, 2) CHECK (
    sf_breadth_cm IS NULL OR (sf_breadth_cm > 0 AND sf_breadth_cm <= 300)
  ),
  ADD COLUMN IF NOT EXISTS sf_height_cm NUMERIC(8, 2) CHECK (
    sf_height_cm IS NULL OR (sf_height_cm > 0 AND sf_height_cm <= 300)
  );

-- 6. Finalize sf_record_paid_order_with_shipping with strict volumetric (ceil) & dimension validation

-- ----------------------------------------------------------------------------
-- SECTION 6 — Production Grants & RLS Hardening (20261122)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS — Production Grants & RLS Security Hardening
-- Migration: 20261122_production_grants_and_rls_hardening.sql
--
-- Purpose:
--   Reconciles verified Production Supabase schema findings without dropping
--   any existing tables, columns, rows, or RPC overloads:
--   1. public.orders:
--      - Revokes unsafe TRUNCATE and direct anon/authenticated privileges.
--      - Ensures service_role has SELECT, INSERT, UPDATE, DELETE.
--      - Enables Row Level Security (all order access goes through server-side
--        Next.js API routes enforcing Bearer token + ownership / Admin RBAC).
--   2. public.categories:
--      - Revokes unsafe INSERT, UPDATE, DELETE, TRUNCATE from anon/authenticated.
--      - Grants read-only SELECT to anon/authenticated (and CRUD to service_role).
--      - Enables Row Level Security with a safe public read policy for active,
--        non-deleted categories only.
--   3. public.sf_category_seller_access:
--      - Revokes unsafe TRUNCATE and direct anon/authenticated privileges.
--      - Grants SELECT, INSERT, UPDATE, DELETE to service_role (fixing missing
--        service_role grants required by Admin Categories API).
--      - Enables Row Level Security.
--
-- Safety:
--   - 100% idempotent (safe to re-run).
--   - Does NOT drop or alter any columns or data.
--   - Does NOT alter existing sf_record_paid_order_and_decrement_stock overloads.
--   - Review and approve before executing against Production.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. public.orders — lock down direct PostgREST access & revoke TRUNCATE
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.orders FROM PUBLIC;
    REVOKE ALL ON TABLE public.orders FROM anon;
    REVOKE ALL ON TABLE public.orders FROM authenticated;

    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.orders TO service_role;

    ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. public.categories — revoke write/TRUNCATE from anon/authenticated;
--    preserve storefront SELECT on published/active rows via RLS policy
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_has_is_active boolean;
  v_has_status boolean;
  v_has_deleted_at boolean;
  v_cond text := 'true';
BEGIN
  IF to_regclass('public.categories') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.categories FROM PUBLIC;
    REVOKE ALL ON TABLE public.categories FROM anon;
    REVOKE ALL ON TABLE public.categories FROM authenticated;

    GRANT SELECT ON TABLE public.categories TO anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.categories TO service_role;

    ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'categories' AND column_name = 'is_active'
    ) INTO v_has_is_active;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'categories' AND column_name = 'status'
    ) INTO v_has_status;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'categories' AND column_name = 'deleted_at'
    ) INTO v_has_deleted_at;

    IF v_has_is_active THEN
      v_cond := v_cond || ' AND coalesce(is_active, true) = true';
    END IF;
    IF v_has_status THEN
      v_cond := v_cond || ' AND lower(coalesce(status, ''published'')) IN (''published'', ''active'')';
    END IF;
    IF v_has_deleted_at THEN
      v_cond := v_cond || ' AND deleted_at IS NULL';
    END IF;

    DROP POLICY IF EXISTS categories_public_read_published ON public.categories;
    EXECUTE format(
      'CREATE POLICY categories_public_read_published ON public.categories FOR SELECT TO anon, authenticated USING (%s)',
      v_cond
    );
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 3. public.sf_category_seller_access — revoke TRUNCATE from anon/authenticated
--    and grant minimum required CRUD privileges to service_role
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_category_seller_access') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.sf_category_seller_access FROM PUBLIC;
    REVOKE ALL ON TABLE public.sf_category_seller_access FROM anon;
    REVOKE ALL ON TABLE public.sf_category_seller_access FROM authenticated;

    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_category_seller_access TO service_role;

    ALTER TABLE public.sf_category_seller_access ENABLE ROW LEVEL SECURITY;
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- SECTION 7 — Coupons Extensions, Canonical Offers, Refunds, Shipments, Store Settings & Cancel RPC (20261123)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS — Complete E-Commerce Upgrade Migration
-- Migration: 20261123_ecommerce_coupons_offers_refunds_fulfillment.sql
--
-- Scope (100% additive & idempotent):
--   1. Extends public.sf_coupons for Advanced Coupon Campaigns including the
--      Welcome 5 kg Coupon: display_name = 'MADUGULA HALWA', code = 'MADUGULAHALWA'
--      (10% off, newly registered customers only, minimum 5,000 g eligible weight).
--   2. Adds public.sf_coupon_redemptions & public.sf_coupon_events.
--   3. Adds public.sf_offers for Admin Offer & Banner Management.
--   4. Adds public.sf_refunds for idempotent Razorpay Refund Management
--      (Scenario A auto-refund, Scenario B pre-dispatch cancel, Scenario C retry/partial).
--   5. Adds public.sf_shipments for Shiprocket Live Fulfillment & AWB Tracking.
--   6. Adds public.sf_order_events for full 17-status order audit timeline.
--   7. Adds public.sf_notification_events for honest email/alert logging.
--   8. Adds public.sf_store_settings for verified GST / FSSAI invoice settings
--      (website_domain = 'swamyfoods.co.in'; gstin defaults to NULL — never fabricated).
--   9. Adds SECURITY DEFINER RPC public.sf_cancel_order_and_restore_stock
--      for atomic pre-dispatch cancellation, stock restoration, and coupon release.
--
-- Preservation Guarantee:
--   - Does NOT drop or modify existing data, tables, or columns.
--   - Does NOT modify existing public.sf_record_paid_order_and_decrement_stock overloads.
--   - Does NOT modify public.addresses or historical orders.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Extend public.sf_coupons (additive columns) & seed MADUGULA HALWA welcome coupon
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.sf_coupons') IS NOT NULL THEN
    ALTER TABLE public.sf_coupons
      ADD COLUMN IF NOT EXISTS display_name text,
      ADD COLUMN IF NOT EXISTS description text,
      ADD COLUMN IF NOT EXISTS campaign_type text NOT NULL DEFAULT 'general',
      ADD COLUMN IF NOT EXISTS max_uses_per_customer integer,
      ADD COLUMN IF NOT EXISTS min_eligible_weight_grams integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS new_customer_only boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS first_order_only boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS eligible_product_ids text[],
      ADD COLUMN IF NOT EXISTS eligible_category_slugs text[],
      ADD COLUMN IF NOT EXISTS eligible_user_ids uuid[],
      ADD COLUMN IF NOT EXISTS auto_display boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS stackable_with_offers boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS view_count integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS apply_count integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS archived_at timestamptz;

    REVOKE ALL ON TABLE public.sf_coupons FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_coupons TO service_role;
    ALTER TABLE public.sf_coupons ENABLE ROW LEVEL SECURITY;

    -- [CANDIDATE FIX] Constraint-independent idempotent seed for welcome coupon MADUGULAHALWA.
    -- Uses explicit existence + legacy-column checks instead of assuming a non-partial UNIQUE(code)
    -- constraint exists on pre-existing public.sf_coupons (avoids PostgreSQL 42P10 errors).
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sf_coupons'
        AND column_name IN ('code', 'discount_type', 'discount_value', 'min_order_amount', 'is_active')
      GROUP BY table_name
      HAVING COUNT(DISTINCT column_name) = 5
    ) THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.sf_coupons WHERE UPPER(BTRIM(code)) = 'MADUGULAHALWA'
      ) THEN
        INSERT INTO public.sf_coupons (
          code,
          display_name,
          description,
          campaign_type,
          discount_type,
          discount_value,
          min_order_amount,
          min_eligible_weight_grams,
          new_customer_only,
          first_order_only,
          max_uses_per_customer,
          auto_display,
          stackable_with_offers,
          is_active
        )
        VALUES (
          'MADUGULAHALWA',
          'MADUGULA HALWA',
          'Special 10% OFF welcome coupon for newly registered customers ordering 5 kg or more of eligible Madugula Halwa packs.',
          '5kg_special',
          'percentage',
          10,
          0,
          5000,
          true,
          true,
          1,
          -- [PHASE A SEED SAFETY] Seeded as inactive & hidden (draft) so no promotional
          -- coupon becomes immediately redeemable in Production until Admin explicitly enables it.
          false,
          false,
          false
        );
      END IF;
    ELSE
      RAISE NOTICE '[SECTION 7] Skipping MADUGULAHALWA welcome coupon seed: expected legacy columns missing on public.sf_coupons.';
    END IF;
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 2. Coupon Redemptions & Coupon Analytics Events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid,
  coupon_code text NOT NULL,
  user_id uuid,
  order_id text,
  discount_amount numeric(12,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'redeemed' CHECK (status IN ('redeemed', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);

CREATE INDEX IF NOT EXISTS sf_coupon_redemptions_code_user_idx
  ON public.sf_coupon_redemptions (coupon_code, user_id, status);
CREATE INDEX IF NOT EXISTS sf_coupon_redemptions_order_idx
  ON public.sf_coupon_redemptions (order_id);

CREATE TABLE IF NOT EXISTS public.sf_coupon_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid,
  coupon_code text NOT NULL,
  user_id uuid,
  event_type text NOT NULL CHECK (event_type IN ('viewed', 'applied', 'redeemed')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_coupon_events_code_type_idx
  ON public.sf_coupon_events (coupon_code, event_type, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Offers & Promotional Banners (Admin controlled)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  subtitle text,
  banner_message text,
  cta_label text,
  cta_href text DEFAULT '/shop',
  scope text NOT NULL DEFAULT 'storewide'
    CHECK (scope IN ('storewide', 'category', 'product', 'banner_only')),
  discount_type text NOT NULL DEFAULT 'none'
    CHECK (discount_type IN ('percentage', 'fixed', 'none')),
  discount_value numeric(12,2) NOT NULL DEFAULT 0,
  max_discount numeric(12,2),
  min_order_amount numeric(12,2) NOT NULL DEFAULT 0,
  min_weight_grams integer NOT NULL DEFAULT 0,
  eligible_category_slugs text[],
  eligible_product_ids text[],
  priority integer NOT NULL DEFAULT 100,
  stackable_with_coupons boolean NOT NULL DEFAULT false,
  show_homepage_banner boolean NOT NULL DEFAULT false,
  show_checkout_banner boolean NOT NULL DEFAULT false,
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  usage_limit integer,
  usage_count integer NOT NULL DEFAULT 0,
  impressions_count integer NOT NULL DEFAULT 0,
  redemptions_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_offers_active_priority_idx
  ON public.sf_offers (is_active, priority ASC, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. Idempotent Razorpay Refunds Ledger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  order_id text,
  user_id uuid,
  razorpay_order_id text,
  razorpay_payment_id text NOT NULL,
  razorpay_refund_id text,
  scenario text NOT NULL
    CHECK (scenario IN (
      'payment_captured_order_failed',
      'customer_pre_dispatch_cancel',
      'admin_manual_full',
      'admin_manual_partial'
    )),
  reason text NOT NULL,
  amount_rupees numeric(12,2) NOT NULL CHECK (amount_rupees > 0),
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  captured_amount_paise integer NOT NULL DEFAULT 0,
  is_partial boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'initiated', 'processed', 'failed')),
  speed_requested text DEFAULT 'normal',
  speed_processed text,
  error_message text,
  retry_count integer NOT NULL DEFAULT 0,
  initiated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE INDEX IF NOT EXISTS sf_refunds_payment_id_idx
  ON public.sf_refunds (razorpay_payment_id);
CREATE INDEX IF NOT EXISTS sf_refunds_order_id_idx
  ON public.sf_refunds (order_id);
CREATE INDEX IF NOT EXISTS sf_refunds_razorpay_refund_id_idx
  ON public.sf_refunds (razorpay_refund_id);
CREATE INDEX IF NOT EXISTS sf_refunds_status_idx
  ON public.sf_refunds (status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 5. Shiprocket Live Shipments & AWB Tracking
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL UNIQUE,
  provider text NOT NULL DEFAULT 'shiprocket',
  shiprocket_order_id text,
  shiprocket_shipment_id text,
  awb_code text,
  courier_name text,
  courier_company_id integer,
  status text NOT NULL DEFAULT 'created',
  current_tracking_status text,
  tracking_url text,
  pickup_scheduled_at timestamptz,
  pickup_token_number text,
  last_tracked_at timestamptz,
  raw_create_response jsonb,
  tracking_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_shipments_awb_idx
  ON public.sf_shipments (awb_code);
CREATE INDEX IF NOT EXISTS sf_shipments_status_idx
  ON public.sf_shipments (status, updated_at DESC);

-- -----------------------------------------------------------------------------
-- 6. Order Lifecycle Audit Events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL,
  event_type text NOT NULL,
  actor_id uuid,
  actor_role text NOT NULL DEFAULT 'system',
  message text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_order_events_order_created_idx
  ON public.sf_order_events (order_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 7. Honest Notification Dispatch Log
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_notification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  order_id text,
  user_id uuid,
  channel text NOT NULL,
  recipient text,
  subject text,
  status text NOT NULL,
  provider text,
  provider_message_id text,
  error_message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sf_notification_events_created_idx
  ON public.sf_notification_events (created_at DESC);
CREATE INDEX IF NOT EXISTS sf_notification_events_order_idx
  ON public.sf_notification_events (order_id);

-- -----------------------------------------------------------------------------
-- 8. Store & Verified GST Invoice Settings (never fabricates GSTIN)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_store_settings (
  id text PRIMARY KEY DEFAULT 'default',
  business_name text NOT NULL DEFAULT 'SWAMY FOODS — Madugula Halwa',
  legal_entity_name text,
  gstin text,
  fssai_license text,
  support_email text NOT NULL DEFAULT 'support@swamyfoods.co.in',
  support_phone text NOT NULL DEFAULT '+91 83282 84650',
  business_address text NOT NULL DEFAULT 'Madugula, Anakapalli District',
  city text NOT NULL DEFAULT 'Madugula',
  state text NOT NULL DEFAULT 'Andhra Pradesh',
  pincode text NOT NULL DEFAULT '531027',
  website_domain text NOT NULL DEFAULT 'swamyfoods.co.in',
  invoice_footer_note text DEFAULT 'Thank you for ordering authentic Madugula Halwa from Swamy Foods.',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.sf_store_settings (
  id,
  business_name,
  gstin,
  support_email,
  support_phone,
  business_address,
  city,
  state,
  pincode,
  website_domain
)
VALUES (
  'default',
  'SWAMY FOODS — Madugula Halwa',
  NULL,
  'support@swamyfoods.co.in',
  '+91 83282 84650',
  'Madugula, Anakapalli District',
  'Madugula',
  'Andhra Pradesh',
  '531027',
  'swamyfoods.co.in'
)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 9. Strict RLS + Service-Role Isolation on ALL New Tables
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'sf_coupon_redemptions',
    'sf_coupon_events',
    'sf_offers',
    'sf_refunds',
    'sf_shipments',
    'sf_order_events',
    'sf_notification_events',
    'sf_store_settings'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', v_table);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
  END LOOP;
END
$$;

-- -----------------------------------------------------------------------------
-- 10. Atomic Pre-Dispatch Order Cancellation + Stock Restore + Coupon Release RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_cancel_order_and_restore_stock(
  p_order_id text,
  p_user_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order record;
  v_status text;
  v_shipment_status text;
  v_item jsonb;
  v_prod_id text;
  v_qty integer;
  v_restored_items integer := 0;
  v_released_coupons integer := 0;
  v_redemption record;
BEGIN
  IF p_order_id IS NULL OR btrim(p_order_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Order ID is required.');
  END IF;

  -- Lock order row to prevent race conditions with concurrent admin dispatch or duplicate cancel clicks
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id::text = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Order not found.');
  END IF;

  IF p_user_id IS NOT NULL AND v_order.user_id IS DISTINCT FROM p_user_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Access denied for this order.');
  END IF;

  v_status := lower(replace(btrim(coalesce(v_order.order_status, '')), ' ', '_'));

  IF v_status NOT IN (
    'pending',
    'new',
    'payment_pending',
    'payment_authorized',
    'paid',
    'confirmed',
    'order_confirmed',
    'processing',
    'preparing',
    'in_progress',
    'packed',
    'ready_to_ship',
    'cancellation_requested'
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', format('Order in "%s" state can no longer be cancelled by customer.', coalesce(v_order.order_status, 'unknown'))
    );
  END IF;

  -- Ensure shipment has not been dispatched
  IF to_regclass('public.sf_shipments') IS NOT NULL THEN
    SELECT lower(coalesce(status, ''))
    INTO v_shipment_status
    FROM public.sf_shipments
    WHERE order_id = p_order_id
    LIMIT 1;

    IF v_shipment_status IN ('shipped', 'in_transit', 'out_for_delivery', 'delivered', 'picked_up') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'This shipment has already been handed over to the courier and cannot be cancelled.'
      );
    END IF;
  END IF;

  -- Mark order cancelled
  UPDATE public.orders
  SET order_status = 'cancelled'
  WHERE id::text = p_order_id;

  -- Atomically restore product stock for each ordered line item
  IF v_order.items IS NOT NULL AND jsonb_typeof(v_order.items::jsonb) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_order.items::jsonb)
    LOOP
      v_prod_id := btrim(coalesce(v_item->>'id', ''));
      v_qty := greatest(0, floor(coalesce((v_item->>'quantity')::numeric, 0))::integer);

      IF v_prod_id <> '' AND v_qty > 0 THEN
        UPDATE public.products
        SET stock = stock + v_qty
        WHERE id::text = v_prod_id
          AND stock IS NOT NULL;

        IF FOUND THEN
          v_restored_items := v_restored_items + 1;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Release coupon redemptions tied to this cancelled order so usage counts stay accurate
  IF to_regclass('public.sf_coupon_redemptions') IS NOT NULL THEN
    FOR v_redemption IN
      UPDATE public.sf_coupon_redemptions
      SET status = 'released',
          released_at = now()
      WHERE order_id = p_order_id
        AND status = 'redeemed'
      RETURNING coupon_id, coupon_code
    LOOP
      v_released_coupons := v_released_coupons + 1;
      IF to_regclass('public.sf_coupons') IS NOT NULL THEN
        UPDATE public.sf_coupons
        SET usage_count = greatest(0, coalesce(usage_count, 0) - 1)
        WHERE (v_redemption.coupon_id IS NOT NULL AND id = v_redemption.coupon_id)
           OR (v_redemption.coupon_id IS NULL AND upper(code) = upper(v_redemption.coupon_code));
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'restored_items', v_restored_items,
    'released_coupons', v_released_coupons,
    'reason', coalesce(p_reason, 'Cancelled before dispatch')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sf_cancel_order_and_restore_stock(text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sf_cancel_order_and_restore_stock(text, uuid, text) TO service_role;

-- ----------------------------------------------------------------------------
-- SECTION 8 — Homepage CMS, Video Reviews, Helpful Votes & Newsletter Subscribers (20261124)
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- SECTION 9 — Admin Control Center, Partners, Commissions & Settlements (20261125)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS — Admin Control Center, India Food Heritage (15 Categories) &
-- Multi-Vendor Business Partner Marketplace Foundation
--
-- Migration: 20261125_admin_control_center_marketplace_heritage.sql
-- Safety Rules:
--   * Strictly additive & idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS)
--   * Zero destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE)
--   * Strict RLS enabled on all new tables; least-privilege grants
--   * Preserves all existing Madugula Halwa products, orders, payments & users
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. CENTRALIZED ADMIN ON/OFF FEATURE CONTROLS (`sf_feature_controls`)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_feature_controls (
  control_key TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (
    category IN ('marketplace', 'storefront', 'payments_refunds', 'shipping', 'notifications')
  ),
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID NULL,
  updated_by_email TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_feature_controls_category
  ON public.sf_feature_controls (category, control_key);

ALTER TABLE public.sf_feature_controls ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_feature_controls'
      AND policyname = 'sf_feature_controls_admin_all'
  ) THEN
    CREATE POLICY sf_feature_controls_admin_all
      ON public.sf_feature_controls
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
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_feature_controls FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.sf_feature_controls TO authenticated;

-- Idempotently seed all centralized Admin ON/OFF switches.
-- Defaults preserve the existing live Madugula Halwa store while keeping
-- Marketplace partner sales & COD safely OFF until Admin explicitly enables them.
INSERT INTO public.sf_feature_controls (control_key, category, label, description, is_enabled)
VALUES
  -- Marketplace Controls
  ('marketplace_enabled', 'marketplace', 'Multi-Vendor Marketplace Mode', 'Master switch for the Business Partner marketplace across registration, login, submissions, and sales.', true),
  ('partner_registration_enabled', 'marketplace', 'Partner Registration', 'Allow new food makers & businesses to submit partner onboarding applications.', true),
  ('partner_login_enabled', 'marketplace', 'Partner Dashboard Login', 'Allow approved Business Partners to access the Partner Portal.', true),
  ('partner_product_submission_enabled', 'marketplace', 'Partner Product Submission', 'Allow approved partners to submit products for Admin review.', true),
  ('partner_product_sales_enabled', 'marketplace', 'Partner Product Sales', 'Allow approved partner products in LIVE categories to be purchased by customers.', false),
  ('partner_auto_approval_enabled', 'marketplace', 'Partner Auto-Approval', 'Always recommended OFF. Keep manual Admin approval required for partner accounts.', false),
  ('partner_settlements_enabled', 'marketplace', 'Partner Settlements Ledger', 'Enable Admin commission & settlement tracking for partner sales (manual Admin release only).', true),
  ('partner_notifications_enabled', 'marketplace', 'Partner Notifications', 'Send operational updates to partners on product approvals and orders.', true),

  -- Storefront & Customer Controls
  ('customer_registration_enabled', 'storefront', 'Customer Registration', 'Allow new retail customers to create accounts.', true),
  ('new_orders_enabled', 'storefront', 'Accept New Customer Orders', 'Master switch for customer checkout and new order placement.', true),
  ('gift_boxes_enabled', 'storefront', 'Gift Boxes Showcase', 'Display Madugula Halwa festive gift boxes on storefront.', true),
  ('custom_gift_boxes_enabled', 'storefront', 'Build Your Own Gift Box', 'Enable custom gift box builder and server-side verification.', true),
  ('reviews_enabled', 'storefront', 'Customer Reviews', 'Show verified customer reviews and allow review submissions.', true),
  ('video_reviews_enabled', 'storefront', 'Customer Video Reviews', 'Show Admin-approved customer video reviews on the homepage.', true),
  ('offers_enabled', 'storefront', 'Special Offers & Festival Banners', 'Apply and display active promotional offers configured by Admin.', true),
  ('coupons_enabled', 'storefront', 'Coupons & Promo Codes', 'Allow customers to validate and apply active coupon codes at checkout.', true),
  ('newsletter_enabled', 'storefront', 'Newsletter Subscription', 'Allow visitors to subscribe to fresh batch & festival offer alerts.', true),

  -- Payment & Refund Controls
  ('razorpay_enabled', 'payments_refunds', 'Razorpay Online Payments', 'Accept prepaid orders via LIVE Razorpay Checkout.', true),
  ('cod_enabled', 'payments_refunds', 'Cash on Delivery (COD)', 'Allow Cash on Delivery payment option when supported by shipping config.', false),
  ('refund_automation_enabled', 'payments_refunds', 'Automated Refund Initiation', 'Automatically initiate Razorpay refunds for eligible pre-dispatch cancellations & failed saves.', true),
  ('customer_cancellation_enabled', 'payments_refunds', 'Customer Pre-Dispatch Cancellation', 'Allow signed-in customers to cancel paid orders before dispatch.', true),
  ('partial_refunds_enabled', 'payments_refunds', 'Admin Partial Refunds', 'Allow Admin to issue verified partial refunds via Razorpay.', true),
  ('refund_auto_retry_enabled', 'payments_refunds', 'Failed Refund Retry Tool', 'Allow Admin to safely retry failed Razorpay refunds with the original idempotency key.', true),

  -- Shipping Controls
  ('shipping_module_enabled', 'shipping', 'Shipping & PIN Code Quotes', 'Enable live shipping rate calculation and PIN code serviceability checks.', true),
  ('shiprocket_enabled', 'shipping', 'Shiprocket Live Courier API', 'Fetch real-time courier rates and shipment workflows from Shiprocket.', true),
  ('gift_packaging_enabled', 'shipping', 'Gift Packaging Option', 'Allow customers to select festive gift packaging at checkout.', true),
  ('free_shipping_campaigns_enabled', 'shipping', 'Free Shipping Campaigns', 'Allow Admin-configured free shipping promotions (OFF by default for loss prevention).', false),
  ('shipping_fallback_enabled', 'shipping', 'Shipping Rate Fallback', 'Keep OFF in production so checkout uses verified live courier quotes only.', false),

  -- Notification Channel & Event Controls
  ('notifications_email_enabled', 'notifications', 'Email Notifications Channel', 'Dispatch transactional emails when RESEND_API_KEY and NOTIFICATION_FROM_EMAIL are configured.', true),
  ('notifications_sms_enabled', 'notifications', 'SMS Notifications Channel', 'Enable SMS notifications when an SMS provider is configured.', false),
  ('notifications_whatsapp_enabled', 'notifications', 'WhatsApp Notifications Channel', 'Enable WhatsApp notifications when a WhatsApp provider is configured.', false),
  ('notify_order_confirmation', 'notifications', 'Order Confirmation Alerts', 'Notify customer when a paid order is confirmed.', true),
  ('notify_payment_confirmation', 'notifications', 'Payment Confirmation Alerts', 'Notify on verified payment capture.', true),
  ('notify_payment_failure', 'notifications', 'Payment / Order Save Failure Alerts', 'Alert Admin immediately if payment succeeds but order save fails.', true),
  ('notify_cancellation', 'notifications', 'Order Cancellation Alerts', 'Notify customer and Admin when an order is cancelled.', true),
  ('notify_refund_updates', 'notifications', 'Refund Status Alerts', 'Notify customer on refund initiation, completion, or failure.', true),
  ('notify_shipment_updates', 'notifications', 'Shipment & Tracking Alerts', 'Notify customer when an order is shipped or tracking updates.', true),
  ('notify_awb_generation', 'notifications', 'AWB Generation Alerts', 'Notify customer when courier AWB is generated.', true),
  ('notify_out_for_delivery', 'notifications', 'Out for Delivery Alerts', 'Notify customer when shipment is out for delivery.', true),
  ('notify_delivery_confirmation', 'notifications', 'Delivery Confirmation Alerts', 'Notify customer when shipment is marked delivered.', true)
ON CONFLICT (control_key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. CATEGORIES EXTENSION — 15 INDIA FOOD HERITAGE CATEGORIES (LIVE / COMING SOON / HIDDEN)
-- -----------------------------------------------------------------------------
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS launch_status TEXT NOT NULL DEFAULT 'coming_soon',
  ADD COLUMN IF NOT EXISTS allow_partner_submissions BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS allow_customer_purchases BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS launch_date DATE NULL,
  ADD COLUMN IF NOT EXISTS commission_rate_pct NUMERIC(5,2) NULL,
  ADD COLUMN IF NOT EXISTS is_heritage_category BOOLEAN NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'categories_launch_status_check'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_launch_status_check
      CHECK (launch_status IN ('live', 'coming_soon', 'hidden'));
  END IF;
END $$;

-- Preserve all existing live published categories (such as existing Madugula Halwa subcategories)
UPDATE public.categories
SET launch_status = 'live',
    allow_customer_purchases = true
WHERE is_published = true
  AND is_active = true
  AND launch_status = 'coming_soon';

-- Idempotently seed all 15 India Food Heritage categories
-- [PHASE A SEED SAFETY] Madugula Halwa = LIVE (ON CONFLICT DO NOTHING preserves existing row);
-- remaining 14 = INACTIVE & HIDDEN (is_published=false, is_active=false, show_on_homepage=false,
-- launch_status='coming_soon') until Admin explicitly activates and launches them.
INSERT INTO public.categories (
  name,
  slug,
  description,
  image_url,
  is_published,
  is_active,
  show_on_homepage,
  is_featured,
  display_order,
  seller_access_mode,
  launch_status,
  allow_partner_submissions,
  allow_customer_purchases,
  is_heritage_category
)
VALUES
  ('Madugula Halwa', 'madugula-halwa', 'Authentic slow-simmered wheat-milk halwa from Madugula, Andhra Pradesh, crafted in pure desi ghee and roasted dry fruits.', '/madugula-halwa-original.png', true, true, true, true, 1, 'selected', 'live', false, true, true),
  ('Indian Traditional Sweets', 'indian-traditional-sweets', 'Regional heirloom mithai prepared using authentic temple-town and family recipes across India.', '/images/heritage/indian-traditional-sweets.webp', false, false, false, false, 2, 'selected', 'coming_soon', false, false, true),
  ('Snacks & Savouries', 'snacks-and-savouries', 'Crisp traditional Andhra and South Indian festive savouries crafted in small batches.', '/images/heritage/snacks-and-savouries.webp', false, false, false, false, 3, 'selected', 'coming_soon', false, false, true),
  ('Premium Dry Fruits', 'premium-dry-fruits', 'Hand-selected whole cashews, almonds, pistachios, and farm-graded dry fruits.', '/images/heritage/premium-dry-fruits.webp', false, false, false, false, 4, 'selected', 'coming_soon', false, false, true),
  ('Rare Village Pulses', 'rare-village-pulses', 'Unpolished heirloom lentils and native village pulses sourced directly from rural farmers.', '/images/heritage/rare-village-pulses.webp', false, false, false, false, 5, 'selected', 'coming_soon', false, false, true),
  ('Andhra Pickles', 'andhra-pickles', 'Sun-cured Avakaya, Gongura, and traditional coastal Andhra pachadis prepared with cold-pressed oil.', '/images/heritage/andhra-pickles.webp', false, false, false, false, 6, 'selected', 'coming_soon', false, false, true),
  ('Indian Regional Pickles', 'indian-regional-pickles', 'Authentic regional pickles celebrating time-honoured preservation craft across Indian states.', '/images/heritage/indian-regional-pickles.webp', false, false, false, false, 7, 'selected', 'coming_soon', false, false, true),
  ('Spices & Masalas', 'spices-and-masalas', 'Single-origin whole spices and stone-ground traditional masala blends with rich aroma.', '/images/heritage/spices-and-masalas.webp', false, false, false, false, 8, 'selected', 'coming_soon', false, false, true),
  ('Millets & Traditional Grains', 'millets-and-traditional-grains', 'Nutritious native Indian millets and ancient heritage grains cleaned and packed naturally.', '/images/heritage/millets-and-traditional-grains.webp', false, false, false, false, 9, 'selected', 'coming_soon', false, false, true),
  ('Forest & Tribal Foods', 'forest-and-tribal-foods', 'Wild forest honey, Araku and Eastern Ghats tribal produce harvested sustainably.', '/images/heritage/forest-and-tribal-foods.webp', false, false, false, false, 10, 'selected', 'coming_soon', false, false, true),
  ('Traditional Rice', 'traditional-rice', 'Heritage aromatic and unpolished traditional Indian rice varieties grown by smallholder farms.', '/images/heritage/traditional-rice.webp', false, false, false, false, 11, 'selected', 'coming_soon', false, false, true),
  ('Papad & Vadiyalu', 'papad-and-vadiyalu', 'Sun-dried homemade appadams, minapa vadiyalu, and traditional Andhra fryums.', '/images/heritage/papad-and-vadiyalu.webp', false, false, false, false, 12, 'selected', 'coming_soon', false, false, true),
  ('Traditional Podi', 'traditional-podi', 'Roasted karivepaku, kandhi, and kobbari spice podis meant to pair with hot steamed rice and ghee.', '/images/heritage/traditional-podi.webp', false, false, false, false, 13, 'selected', 'coming_soon', false, false, true),
  ('Organic & Natural Foods', 'organic-and-natural-foods', 'Pure palm jaggery, organic bellam, cold-pressed oils, and chemical-free pantry staples.', '/images/heritage/organic-and-natural-foods.webp', false, false, false, false, 14, 'selected', 'coming_soon', false, false, true),
  ('Festival Gift Hampers', 'festival-gift-hampers', 'Curated heritage gift boxes for Diwali, Sankranti, weddings, and corporate gifting.', '/images/heritage/festival-gift-hampers.webp', false, false, false, false, 15, 'selected', 'coming_soon', false, false, true)
-- [CANDIDATE FIX] Predicate matches partial unique index categories_slug_unique_idx (WHERE slug IS NOT NULL)
-- and is also satisfied if a non-partial UNIQUE(slug) constraint already exists on public.categories.
ON CONFLICT (slug) WHERE slug IS NOT NULL DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. PRODUCTS EXTENSION — PARTNER APPROVAL WORKFLOW & COMMISSION METADATA
-- -----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS approval_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS approved_by UUID NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS commission_rate_pct NUMERIC(5,2) NULL,
  ADD COLUMN IF NOT EXISTS min_order_qty INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS max_order_qty INTEGER NULL,
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS package_weight_grams INTEGER NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'products_approval_status_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_approval_status_check
      CHECK (approval_status IN ('approved', 'pending_approval', 'rejected', 'suspended'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_products_approval_status
  ON public.products (approval_status, is_active);

-- -----------------------------------------------------------------------------
-- 4. BUSINESS PARTNERS (`sf_partners`) — ONBOARDING, APPROVAL & INDEPENDENT CONTROLS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NULL,
  business_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'Andhra Pradesh',
  district TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  food_type TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  verification_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN ('pending_approval', 'approved', 'rejected', 'suspended')
  ),
  allow_login BOOLEAN NOT NULL DEFAULT false,
  allow_product_submission BOOLEAN NOT NULL DEFAULT false,
  allow_product_sales BOOLEAN NOT NULL DEFAULT false,
  allow_settlements BOOLEAN NOT NULL DEFAULT false,
  commission_rate_pct NUMERIC(5,2) NULL,
  permitted_category_slugs TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  admin_notes TEXT NULL,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_partners_status ON public.sf_partners (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sf_partners_email ON public.sf_partners (LOWER(email));

ALTER TABLE public.sf_partners ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_partners'
      AND policyname = 'sf_partners_admin_all'
  ) THEN
    CREATE POLICY sf_partners_admin_all
      ON public.sf_partners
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
  END IF;

  DROP POLICY IF EXISTS sf_partners_self_read ON public.sf_partners;
  CREATE POLICY sf_partners_self_read
    ON public.sf_partners
    FOR SELECT
    TO authenticated
    USING (
      user_id = auth.uid()
      AND status <> 'suspended'
      AND EXISTS (
        SELECT 1 FROM public.sf_profiles p
        WHERE p.user_id = auth.uid()
          AND p.is_active = true
      )
    );
END $$;

-- [CANDIDATE FIX] Revoke ALL (including default authenticated TRUNCATE/DML) before least-privilege grants
REVOKE ALL ON TABLE public.sf_partners FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partners TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partners TO service_role;

-- -----------------------------------------------------------------------------
-- 5. COMMISSION SETTINGS (`sf_commission_settings`) & PARTNER SETTLEMENTS (`sf_partner_settlements`)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_commission_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  default_commission_pct NUMERIC(5,2) NOT NULL DEFAULT 15.00 CHECK (
    default_commission_pct >= 0 AND default_commission_pct <= 100
  ),
  settlement_schedule TEXT NOT NULL DEFAULT 'weekly' CHECK (
    settlement_schedule IN ('weekly', 'biweekly', 'monthly', 'manual')
  ),
  min_settlement_amount NUMERIC(10,2) NOT NULL DEFAULT 500.00 CHECK (
    min_settlement_amount >= 0
  ),
  deduct_refunds BOOLEAN NOT NULL DEFAULT true,
  adjust_cancellations BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.sf_commission_settings (
  id, default_commission_pct, settlement_schedule, min_settlement_amount, deduct_refunds, adjust_cancellations
)
VALUES ('default', 15.00, 'weekly', 500.00, true, true)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.sf_commission_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_commission_settings'
      AND policyname = 'sf_commission_settings_admin_all'
  ) THEN
    CREATE POLICY sf_commission_settings_admin_all
      ON public.sf_commission_settings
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
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_commission_settings FROM anon;
GRANT SELECT, UPDATE ON TABLE public.sf_commission_settings TO authenticated;

CREATE TABLE IF NOT EXISTS public.sf_partner_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_user_id UUID NOT NULL,
  partner_id UUID NULL REFERENCES public.sf_partners(id) ON DELETE SET NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  eligible_orders_count INTEGER NOT NULL DEFAULT 0,
  gross_sales NUMERIC(12,2) NOT NULL DEFAULT 0,
  refund_deductions NUMERIC(12,2) NOT NULL DEFAULT 0,
  cancellation_adjustments NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 15.00,
  commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_payable NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN ('draft', 'pending_approval', 'approved', 'paid', 'on_hold', 'cancelled')
  ),
  authorized_by UUID NULL,
  authorized_at TIMESTAMPTZ NULL,
  payout_reference TEXT NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_settlements_partner
  ON public.sf_partner_settlements (partner_user_id, created_at DESC);

ALTER TABLE public.sf_partner_settlements ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_partner_settlements'
      AND policyname = 'sf_partner_settlements_admin_all'
  ) THEN
    CREATE POLICY sf_partner_settlements_admin_all
      ON public.sf_partner_settlements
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
  END IF;

  DROP POLICY IF EXISTS sf_partner_settlements_self_read ON public.sf_partner_settlements;
  CREATE POLICY sf_partner_settlements_self_read
    ON public.sf_partner_settlements
    FOR SELECT
    TO authenticated
    USING (
      partner_user_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.sf_profiles p
        WHERE p.user_id = auth.uid()
          AND p.is_active = true
      )
      AND EXISTS (
        SELECT 1 FROM public.sf_partners sp
        WHERE sp.user_id = auth.uid()
          AND sp.status = 'approved'
          AND sp.allow_login = true
      )
    );
END $$;

-- [CANDIDATE FIX] Revoke ALL from PUBLIC, anon, authenticated (closes default TRUNCATE/DML gap)
REVOKE ALL ON TABLE public.sf_partner_settlements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partner_settlements TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_settlements TO service_role;

-- -----------------------------------------------------------------------------
-- 6. HOMEPAGE SECTION REGISTRATION FOR INDIA FOOD HERITAGE SHOWCASE
-- -----------------------------------------------------------------------------
INSERT INTO public.sf_homepage_sections (
  section_key, label, is_enabled, display_order, eyebrow, heading, description, cta_label, cta_url, image_url, config_json
)
VALUES (
  'india_heritage',
  'Discover India''s Food Heritage (15 Categories)',
  true,
  25,
  'Discover India''s Food Heritage',
  'Authentic Regional Foods — Starting With Madugula Halwa',
  'Madugula Halwa is LIVE today. Fourteen more traditional Indian food heritage categories are preparing for launch under strict quality standards.',
  'Explore Madugula Halwa',
  '/shop',
  '/madugula-halwa-original.png',
  '{}'::jsonb
)
ON CONFLICT (section_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- SECTION 10 — Direct Customer-Partner Marketplace Suborders & Inventory History (20261126)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS — Direct Customer-to-Business Partner Marketplace Migration
--
-- Migration: 20261126_direct_customer_partner_marketplace.sql
--
-- IMPORTANT: PREPARE FOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY ON PRODUCTION.
-- PREREQUISITE: database/migrations/20261125_admin_control_center_marketplace_heritage.sql
--
-- Safety Guarantees:
--   * Strictly additive & idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / ON CONFLICT DO NOTHING)
--   * Zero destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE)
--   * Zero mutations to existing live user roles, products, orders, payments, or shipments
--   * Preserves all existing Madugula Halwa sales, Razorpay LIVE, and Shiprocket LIVE flows
--   * Enforces strict Row Level Security (RLS) on every new table (Partner A cannot see Partner B)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. PRODUCTS EXTENSION — BULK QUANTITY PRICE SLABS, MRP, SKU & SELLER LABEL
-- -----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS bulk_price_slabs JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS mrp NUMERIC(10,2) NULL,
  ADD COLUMN IF NOT EXISTS sku TEXT NULL,
  ADD COLUMN IF NOT EXISTS seller_business_name TEXT NULL;

-- -----------------------------------------------------------------------------
-- 2. UNIFIED 3-ROLE CONSTRAINT COMPATIBILITY ON `sf_profiles`
--    Preserves all existing 'retail' customer rows untouched while also allowing
--    'customer' in the check constraint for future unified Customer accounts.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  existing_constraint_name TEXT;
BEGIN
  SELECT conname INTO existing_constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.sf_profiles'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%role%'
    AND pg_get_constraintdef(oid) NOT ILIKE '%customer%'
  LIMIT 1;

  IF existing_constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.sf_profiles DROP CONSTRAINT %I', existing_constraint_name);
    ALTER TABLE public.sf_profiles
      ADD CONSTRAINT sf_profiles_role_check
      CHECK (role IN ('admin', 'retail', 'customer', 'business_partner'));
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. ISOLATED SELLER SUBORDERS (`sf_seller_suborders`)
--    Enables direct Customer-to-Business Partner orders and Multi-Seller carts:
--      * 1 parent order in `public.orders` (single customer checkout & Razorpay payment)
--      * 1 isolated suborder per seller in `public.sf_seller_suborders`
--      * Proportional shipping allocation, independent fulfilment status & AWB tracking
--      * Separate per-seller commission & net seller payable calculation
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_seller_suborders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL,
  seller_key TEXT NOT NULL,
  seller_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  seller_name TEXT NOT NULL DEFAULT 'SWAMY FOODS',
  is_first_party BOOLEAN NOT NULL DEFAULT false,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  item_count INTEGER NOT NULL DEFAULT 0 CHECK (item_count >= 0),
  total_weight_grams INTEGER NOT NULL DEFAULT 0 CHECK (total_weight_grams >= 0),
  subtotal_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal_amount >= 0),
  allocated_shipping_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (allocated_shipping_amount >= 0),
  commission_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (commission_rate_pct >= 0 AND commission_rate_pct <= 100),
  commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
  net_seller_payable NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (net_seller_payable >= 0),
  payment_status TEXT NOT NULL DEFAULT 'paid',
  fulfillment_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (
    fulfillment_status IN (
      'confirmed',
      'processing',
      'packed',
      'ready_to_ship',
      'shipped',
      'out_for_delivery',
      'delivered',
      'cancelled'
    )
  ),
  courier_name TEXT NULL,
  awb_code TEXT NULL,
  tracking_url TEXT NULL,
  partner_notes TEXT NULL,
  dispatched_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sf_seller_suborders_order_seller_unique UNIQUE (order_id, seller_key)
);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_seller_created
  ON public.sf_seller_suborders (seller_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_order
  ON public.sf_seller_suborders (order_id);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_status_created
  ON public.sf_seller_suborders (fulfillment_status, created_at DESC);

ALTER TABLE public.sf_seller_suborders ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Admin: full access
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_seller_suborders'
      AND policyname = 'sf_seller_suborders_admin_all'
  ) THEN
    CREATE POLICY sf_seller_suborders_admin_all
      ON public.sf_seller_suborders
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
  END IF;

  -- Business Partner: strictly read own suborders ONLY when approved & non-suspended (Partner A never sees Partner B)
  DROP POLICY IF EXISTS sf_seller_suborders_partner_select_own ON public.sf_seller_suborders;
  CREATE POLICY sf_seller_suborders_partner_select_own
    ON public.sf_seller_suborders
    FOR SELECT
    TO authenticated
    USING (
      seller_user_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.sf_profiles p
        WHERE p.user_id = auth.uid()
          AND p.role = 'business_partner'
          AND p.is_active = true
      )
      AND EXISTS (
        SELECT 1 FROM public.sf_partners sp
        WHERE sp.user_id = auth.uid()
          AND sp.status = 'approved'
          AND sp.allow_login = true
      )
    );

  -- Direct client reads & writes are intentionally NOT granted to `authenticated` so partners
  -- and customers read/write strictly through server-side Next.js APIs using service_role
  -- (which also avoids evaluating the customer subquery against revoked public.orders).

  -- Customer defense-in-depth policy (retained alongside service_role-only grants)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_seller_suborders'
      AND policyname = 'sf_seller_suborders_customer_select_own'
  ) THEN
    CREATE POLICY sf_seller_suborders_customer_select_own
      ON public.sf_seller_suborders
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.orders o
          WHERE o.id::text = sf_seller_suborders.order_id
            AND o.user_id = auth.uid()
        )
      );
  END IF;
END $$;

-- [PHASE A SECURITY FIX] Strictly service_role-only (zero authenticated table grants;
-- reconciles with verify_security_supplement.sql Check S1 and eliminates direct JWT access).
REVOKE ALL ON TABLE public.sf_seller_suborders FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_seller_suborders FROM anon;
REVOKE ALL ON TABLE public.sf_seller_suborders FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_seller_suborders TO service_role;

-- -----------------------------------------------------------------------------
-- 4. INVENTORY AUDIT HISTORY (`sf_inventory_history`)
--    Tracks stock deductions, cancellations/restorations, and manual adjustments.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_inventory_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id TEXT NOT NULL,
  owner_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  change_type TEXT NOT NULL CHECK (
    change_type IN (
      'order_deduction',
      'order_cancellation_restore',
      'partner_adjustment',
      'admin_adjustment',
      'initial_stock'
    )
  ),
  previous_stock INTEGER NOT NULL,
  delta_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL CHECK (new_stock >= 0),
  order_id TEXT NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_inventory_history_product_created
  ON public.sf_inventory_history (product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_inventory_history_owner_created
  ON public.sf_inventory_history (owner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_inventory_history_order_id
  ON public.sf_inventory_history (order_id)
  WHERE order_id IS NOT NULL;

ALTER TABLE public.sf_inventory_history ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_inventory_history'
      AND policyname = 'sf_inventory_history_admin_all'
  ) THEN
    CREATE POLICY sf_inventory_history_admin_all
      ON public.sf_inventory_history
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
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_inventory_history'
      AND policyname = 'sf_inventory_history_owner_select'
  ) THEN
    CREATE POLICY sf_inventory_history_owner_select
      ON public.sf_inventory_history
      FOR SELECT
      TO authenticated
      USING (owner_user_id = auth.uid());
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_inventory_history FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_inventory_history FROM anon;
REVOKE ALL ON TABLE public.sf_inventory_history FROM authenticated;
GRANT SELECT ON TABLE public.sf_inventory_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_inventory_history TO service_role;

-- -----------------------------------------------------------------------------
-- 5. SEED NEW INDEPENDENT ADMIN ON/OFF MARKETPLACE FEATURE CONTROLS
-- -----------------------------------------------------------------------------
INSERT INTO public.sf_feature_controls (control_key, category, label, description, is_enabled)
VALUES
  (
    'partner_product_approval_required',
    'marketplace',
    'Partner Product Approval Required',
    'Require Admin approval before newly submitted Business Partner products go live on the storefront.',
    true
  ),
  (
    'multi_seller_cart_enabled',
    'marketplace',
    'Multi-Seller Cart & Split Orders',
    'Allow a Customer to buy products from multiple Business Partners in a single checkout with isolated seller suborders.',
    true
  ),
  (
    'bulk_quantity_buying_enabled',
    'marketplace',
    'Bulk Quantity Buying',
    'Allow Customers to order larger / bulk quantities directly from approved Business Partners within stock & max limits.',
    true
  ),
  (
    'bulk_price_slabs_enabled',
    'marketplace',
    'Bulk Quantity Price Slabs',
    'Apply server-verified tiered unit price slabs when Customers order qualifying bulk quantities.',
    true
  ),
  (
    'platform_commission_enabled',
    'marketplace',
    'Platform Commission Calculation',
    'Calculate and record SWAMY FOODS marketplace commission on approved Business Partner sales.',
    true
  ),
  (
    'referral_program_enabled',
    'storefront',
    'Referral Program',
    'Enable Customer referral rewards and referral tracking when configured by Admin.',
    false
  )
ON CONFLICT (control_key) DO NOTHING;

-- Update Customer Registration description wording cleanly without changing its is_enabled state
UPDATE public.sf_feature_controls
SET description = 'Allow new Customers (single or bulk buyers) to create accounts.'
WHERE control_key = 'customer_registration_enabled';

-- ----------------------------------------------------------------------------
-- SECTION 11 — Canonical Repaired Paid-Order + Shipping RPC & Payment Intent Statuses (20261127)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS — Critical Paid Order + Shipping Atomic RPC Repair Migration
--
-- File: database/migrations/20261127_repair_paid_order_shipping_rpc.sql
--
-- IMPORTANT: PREPARE FOR REVIEW ONLY — DO NOT EXECUTE WITHOUT EXPLICIT APPROVAL.
-- TEST ON STAGING / PREVIEW SUPABASE FIRST BEFORE RUNNING ON PRODUCTION.
--
-- Root Cause Addressed (Live Incident: pay_U4D0vyXOSzEmt5, ₹275.72):
--   Production Supabase had only the 3 legacy pre-shipping overloads of
--   `public.sf_record_paid_order_and_decrement_stock`, which have no
--   `p_shipping_amount` parameter and reject any order where
--   `p_total_amount <> p_subtotal_amount - p_discount_amount` (e.g. ₹275.72 <> ₹200).
--   Meanwhile, `public.sf_record_paid_order_with_shipping` and its supporting
--   tables (`sf_shipping_settings`, `sf_payment_intents`, `sf_razorpay_webhook_events`,
--   and `orders` shipping columns) were not yet deployed on production.
--
-- Safety Guarantees:
--   * Strictly additive & idempotent (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / CREATE OR REPLACE)
--   * Wrapped in BEGIN ... COMMIT for atomic execution
--   * Preserves ALL existing products, categories, coupons (`sf_coupons`), profiles, and orders
--   * Preserves ALL 3 legacy `sf_record_paid_order_and_decrement_stock` overloads untouched
--   * Never duplicates unique index on `public.orders(razorpay_payment_id)`
--   * Enforces strict `service_role`-only EXECUTE permission on the payment RPC
--   * Supports Shiprocket Live shipping, gift packaging, bulk price slabs,
--     promotional offers (`sf_offers`), and eligible-subset coupons (`MADUGULAHALWA`)
-- =============================================================================


CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. Ensure Shipping Settings Table & Default Row (`sf_shipping_settings`)
-- -----------------------------------------------------------------------------
-- [CONSOLIDATED] public.sf_shipping_settings already created above; additive ALTER TABLE statements below remain active.

ALTER TABLE public.sf_shipping_settings
  ADD COLUMN IF NOT EXISTS additional_packaging_weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS courier_fallback_to_rate_table boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cod_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cod_charge numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS free_shipping_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_package_length_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS default_package_breadth_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS default_package_height_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS volumetric_divisor integer NOT NULL DEFAULT 5000,
  ADD COLUMN IF NOT EXISTS require_dimensions_for_checkout boolean NOT NULL DEFAULT false;

INSERT INTO public.sf_shipping_settings (
  id, pickup_pincode, packaging_weight_grams, additional_packaging_weight_grams,
  gift_packaging_extra_grams, gift_packaging_charge, free_shipping_enabled,
  free_shipping_threshold, free_shipping_applies_to_discounted,
  default_product_weight_grams, volumetric_divisor, require_dimensions_for_checkout,
  serviceability_mode, use_verified_courier_api, courier_provider,
  courier_fallback_to_rate_table, cod_enabled, cod_charge
)
VALUES (
  'default', '531027', 100, 0,
  150, 0, false,
  NULL, true,
  500, 5000, false,
  'all_indian_pincodes', true, 'shiprocket',
  false, false, 0
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.sf_shipping_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_shipping_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_shipping_settings TO service_role;

-- -----------------------------------------------------------------------------
-- 2. Additive Shipping Columns on `public.orders` + Optional Product Dimensions
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS shipping_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS product_weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS packaging_weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_weight_grams integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pickup_pincode text,
  ADD COLUMN IF NOT EXISTS destination_pincode text,
  ADD COLUMN IF NOT EXISTS shipping_zone text,
  ADD COLUMN IF NOT EXISTS shipping_details jsonb;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sf_length_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS sf_breadth_cm numeric(8, 2),
  ADD COLUMN IF NOT EXISTS sf_height_cm numeric(8, 2);

-- Ensure unique razorpay_payment_id index exists without duplicating existing unique indexes
DO $$
DECLARE
  v_has_unique_idx boolean := false;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_index ix
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
    WHERE ns.nspname = 'public'
      AND t.relname = 'orders'
      AND ix.indisunique = true
      AND ix.indnatts = 1
      AND a.attname = 'razorpay_payment_id'
  ) INTO v_has_unique_idx;

  IF NOT v_has_unique_idx THEN
    EXECUTE $idx$
      CREATE UNIQUE INDEX IF NOT EXISTS orders_razorpay_payment_id_unique_idx
        ON public.orders (razorpay_payment_id)
        WHERE razorpay_payment_id IS NOT NULL AND btrim(razorpay_payment_id) <> ''
    $idx$;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Server-Verified Payment Intents & Webhook Event Deduplication Tables
--    (Strictly server-side `service_role` only; zero browser/anon access)
-- -----------------------------------------------------------------------------
-- [CONSOLIDATED] public.sf_payment_intents already created above; additive ALTER TABLE statements below remain active.

-- Upgrade existing `sf_payment_intents_status_check` if it only allowed 4 statuses
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'public.sf_payment_intents'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%status%'
    AND pg_get_constraintdef(oid) NOT ILIKE '%refund_initiated%'
  LIMIT 1;

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.sf_payment_intents DROP CONSTRAINT %I', v_conname);
    ALTER TABLE public.sf_payment_intents
      ADD CONSTRAINT sf_payment_intents_status_check
      CHECK (status IN ('created', 'completed', 'failed', 'expired', 'refund_initiated', 'refund_failed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS sf_payment_intents_user_idx
  ON public.sf_payment_intents (user_id, created_at DESC);

ALTER TABLE public.sf_payment_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_payment_intents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_payment_intents TO service_role;

-- [CONSOLIDATED] public.sf_razorpay_webhook_events already created above; additive ALTER TABLE statements below remain active.

CREATE INDEX IF NOT EXISTS sf_razorpay_webhook_events_payment_idx
  ON public.sf_razorpay_webhook_events (razorpay_payment_id, received_at DESC);

ALTER TABLE public.sf_razorpay_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_razorpay_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_razorpay_webhook_events TO service_role;

-- -----------------------------------------------------------------------------
-- 4. Repaired 23-Parameter Atomic Paid Order + Shipping RPC
--    Preserves all 3 legacy `sf_record_paid_order_and_decrement_stock` overloads.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_record_paid_order_with_shipping(
  p_customer_name text,
  p_customer_mobile text,
  p_address text,
  p_city text,
  p_state text,
  p_pincode text,
  p_items jsonb,
  p_total_amount numeric,
  p_razorpay_order_id text,
  p_razorpay_payment_id text,
  p_razorpay_signature text,
  p_user_id uuid,
  p_subtotal_amount numeric,
  p_discount_amount numeric,
  p_coupon_code text DEFAULT NULL,
  p_shipping_amount numeric DEFAULT 0,
  p_product_weight_grams integer DEFAULT 0,
  p_packaging_weight_grams integer DEFAULT 0,
  p_total_weight_grams integer DEFAULT 0,
  p_pickup_pincode text DEFAULT NULL,
  p_destination_pincode text DEFAULT NULL,
  p_shipping_zone text DEFAULT NULL,
  p_shipping_details jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing record;
  v_order record;
  v_settings record;
  v_intent record;
  v_item jsonb;
  v_agg record;
  v_prod record;
  v_qty_text text;
  v_qty integer;
  v_coupon record;
  v_coupon_count integer := 0;
  v_packaging_type text := 'standard';
  v_packaging_charge numeric := 0;
  v_expected_packaging_charge numeric := 0;
  v_cod_charge numeric := 0;
  v_expected_total numeric;
  v_current_stock numeric;
  v_unit_price numeric;
  v_slab jsonb;
  v_slab_min integer;
  v_slab_price numeric;
  v_best_slab_min integer;
  v_has_bulk_col boolean := false;
  v_bulk_slabs jsonb;
  v_db_subtotal numeric := 0;
  v_db_discount numeric := 0;
  v_max_coupon_discount numeric := 0;
  v_default_product_weight integer := 500;
  v_std_pack_grams integer := 100;
  v_add_pack_grams integer := 0;
  v_gift_pack_grams integer := 150;
  v_gift_pack_charge numeric := 0;
  v_vol_divisor integer;
  v_unit_weight integer := 500;
  v_name_weight_match text[];
  v_db_product_weight_grams integer := 0;
  v_db_packaging_weight_grams integer := 0;
  v_db_total_weight_grams integer := 0;
  v_all_products_have_dims boolean := true;
  v_prod_dim_count integer := 0;
  v_default_dim_count integer := 0;
  v_stacked_l numeric := 0;
  v_stacked_b numeric := 0;
  v_stacked_h numeric := 0;
  v_dim_l numeric;
  v_dim_b numeric;
  v_dim_h numeric;
  v_vol_raw_grams numeric;
  v_db_volumetric_weight_grams integer := NULL;
  v_db_chargeable_weight_grams integer := 0;
  v_claimed_chargeable integer := NULL;
  v_courier_charge_weight integer := NULL;
  v_rate_source text;
  v_courier_name text;
  v_dest_pincode text;
  v_updated_rows integer := 0;
BEGIN
  IF coalesce(btrim(p_razorpay_payment_id), '') = ''
    OR coalesce(btrim(p_razorpay_order_id), '') = ''
    OR p_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Missing verified payment or user reference.'
    );
  END IF;

  -- Serialize concurrent callers (browser callback + Razorpay webhook) for the same payment ID
  PERFORM pg_advisory_xact_lock(hashtext(btrim(p_razorpay_payment_id)));

  -- Idempotency check by razorpay_payment_id before any validation or locks
  SELECT * INTO v_existing
  FROM public.orders
  WHERE razorpay_payment_id = p_razorpay_payment_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'duplicate', true,
      'order', to_jsonb(v_existing)
    );
  END IF;

  -- Strict cart items & quantity validation
  IF p_items IS NULL
    OR jsonb_typeof(p_items) <> 'array'
    OR jsonb_array_length(p_items) < 1
    OR jsonb_array_length(p_items) > 50 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Cart items are required.'
    );
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object'
      OR coalesce(btrim(v_item->>'id'), '') = ''
      OR NOT (v_item ? 'quantity') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    END IF;

    v_qty_text := btrim(coalesce(v_item->>'quantity', ''));
    IF v_qty_text !~ '^[0-9]+$' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    END IF;

    v_qty := v_qty_text::integer;
    IF v_qty < 1 OR v_qty > 99 THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    END IF;
  END LOOP;

  -- Reject unverified shipping source, missing courier, or automatic free-shipping bypass
  v_rate_source := lower(coalesce(btrim(p_shipping_details->>'rate_source'), ''));
  v_courier_name := btrim(coalesce(p_shipping_details->>'courier_name', ''));
  v_dest_pincode := coalesce(nullif(btrim(p_destination_pincode), ''), btrim(coalesce(p_pincode, '')));

  IF v_rate_source <> 'verified_courier_api' OR v_courier_name = '' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Verified Shiprocket live courier quote is required.'
    );
  END IF;

  IF lower(coalesce(btrim(p_shipping_details->>'free_shipping_applied'), 'false')) = 'true' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Automatic free shipping is disabled.'
    );
  END IF;

  IF p_subtotal_amount IS NULL
    OR p_subtotal_amount <= 0
    OR coalesce(p_discount_amount, 0) < 0
    OR coalesce(p_discount_amount, 0) > p_subtotal_amount
    OR p_shipping_amount IS NULL
    OR p_shipping_amount <= 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid subtotal, discount, or live shipping amount.'
    );
  END IF;

  v_packaging_type := lower(coalesce(nullif(btrim(p_shipping_details->>'packaging_type'), ''), 'standard'));
  IF v_packaging_type NOT IN ('standard', 'gift') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid packaging type.'
    );
  END IF;

  BEGIN
    v_packaging_charge := coalesce(nullif(btrim(p_shipping_details->>'packaging_charge'), '')::numeric, 0);
    v_cod_charge := coalesce(nullif(btrim(p_shipping_details->>'cod_charge'), '')::numeric, 0);
  EXCEPTION
    WHEN invalid_text_representation THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid packaging or COD charge.'
      );
  END;

  IF v_packaging_charge < 0 OR v_cod_charge < 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid packaging or COD charge.'
    );
  END IF;

  -- Load shipping settings
  SELECT * INTO v_settings
  FROM public.sf_shipping_settings
  WHERE id = 'default'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Shipping settings are not initialized.'
    );
  END IF;

  v_vol_divisor := v_settings.volumetric_divisor;
  IF v_vol_divisor IS NULL OR v_vol_divisor < 1000 OR v_vol_divisor > 10000 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid volumetric divisor in shipping settings.'
    );
  END IF;

  v_default_product_weight := coalesce(v_settings.default_product_weight_grams, 500);
  v_std_pack_grams := coalesce(v_settings.packaging_weight_grams, 100);
  v_add_pack_grams := coalesce(v_settings.additional_packaging_weight_grams, 0);
  v_gift_pack_grams := coalesce(v_settings.gift_packaging_extra_grams, 150);
  v_gift_pack_charge := coalesce(v_settings.gift_packaging_charge, 0);

  v_default_dim_count :=
    (CASE WHEN v_settings.default_package_length_cm IS NOT NULL THEN 1 ELSE 0 END)
    + (CASE WHEN v_settings.default_package_breadth_cm IS NOT NULL THEN 1 ELSE 0 END)
    + (CASE WHEN v_settings.default_package_height_cm IS NOT NULL THEN 1 ELSE 0 END);

  IF v_default_dim_count IN (1, 2) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Incomplete default package dimensions in shipping settings.'
    );
  END IF;

  IF v_default_dim_count = 3 THEN
    IF v_settings.default_package_length_cm <= 0 OR v_settings.default_package_length_cm > 300
      OR v_settings.default_package_breadth_cm <= 0 OR v_settings.default_package_breadth_cm > 300
      OR v_settings.default_package_height_cm <= 0 OR v_settings.default_package_height_cm > 300 THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid default package dimensions in shipping settings.'
      );
    END IF;
  END IF;

  v_expected_packaging_charge := CASE
    WHEN v_packaging_type = 'gift' THEN round(v_gift_pack_charge::numeric, 2)
    ELSE 0::numeric
  END;

  IF round(v_packaging_charge::numeric, 2) <> v_expected_packaging_charge THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Packaging charge does not match server shipping settings.'
    );
  END IF;

  -- Packaging weight is counted exactly once per parcel
  v_db_packaging_weight_grams := v_std_pack_grams + v_add_pack_grams + CASE
    WHEN v_packaging_type = 'gift' THEN v_gift_pack_grams
    ELSE 0
  END;

  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'products'
      AND column_name = 'bulk_price_slabs'
  ) INTO v_has_bulk_col;

  -- Subtransaction: any exception rolls back ALL stock, coupon, and order mutations
  BEGIN
    -- Verify server-recorded payment intent (proves Shiprocket live quote came from server)
    SELECT * INTO v_intent
    FROM public.sf_payment_intents
    WHERE razorpay_order_id = p_razorpay_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Server payment intent not found for this Razorpay order.';
    END IF;

    IF v_intent.user_id <> p_user_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Payment intent user mismatch.';
    END IF;

    IF coalesce(nullif(btrim(v_intent.destination_pincode), ''), btrim(v_intent.pincode)) <> v_dest_pincode THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Delivery PIN code does not match verified payment intent.';
    END IF;

    IF lower(coalesce(btrim(v_intent.shipping_details->>'rate_source'), '')) <> 'verified_courier_api'
      OR btrim(coalesce(v_intent.shipping_details->>'courier_name', '')) <> v_courier_name THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Courier quote does not match server-verified payment intent.';
    END IF;

    IF round(v_intent.shipping_amount::numeric, 2) <> round(p_shipping_amount::numeric, 2)
      OR round(v_intent.packaging_charge::numeric, 2) <> round(v_expected_packaging_charge::numeric, 2)
      OR round(v_intent.total_amount::numeric, 2) <> round(p_total_amount::numeric, 2) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Order amounts do not match server-verified payment intent.';
    END IF;

    -- PASS 1: Lock and validate ALL aggregated products, prices (incl. bulk slabs), weights, and dimensions
    FOR v_agg IN
      SELECT
        CASE
          WHEN btrim(elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN lower(btrim(elem->>'id'))
          ELSE btrim(elem->>'id')
        END AS prod_id,
        sum((btrim(elem->>'quantity'))::integer)::integer AS total_qty
      FROM jsonb_array_elements(p_items) AS elem
      GROUP BY 1
      ORDER BY 1
    LOOP
      IF v_agg.total_qty < 1 OR v_agg.total_qty > 99 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Total quantity for a product cannot exceed 99.';
      END IF;

      SELECT
        id, name, price, stock, is_active, deleted_at,
        sf_accepting_orders, sf_out_of_stock, sf_weight_grams,
        sf_length_cm, sf_breadth_cm, sf_height_cm
      INTO v_prod
      FROM public.products
      WHERE id::text = v_agg.prod_id
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Product %s not found.', v_agg.prod_id);
      END IF;

      IF v_prod.deleted_at IS NOT NULL
        OR v_prod.is_active IS FALSE
        OR v_prod.sf_accepting_orders IS FALSE
        OR v_prod.sf_out_of_stock IS TRUE THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Product %s is unavailable.', v_prod.name);
      END IF;

      IF v_prod.price IS NULL OR v_prod.price <= 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Invalid price for %s.', v_prod.name);
      END IF;

      v_unit_price := v_prod.price;

      -- Support bulk quantity price slabs when `products.bulk_price_slabs` exists
      IF v_has_bulk_col THEN
        EXECUTE 'SELECT bulk_price_slabs FROM public.products WHERE id::text = $1'
          INTO v_bulk_slabs
          USING v_agg.prod_id;

        IF v_bulk_slabs IS NOT NULL AND jsonb_typeof(v_bulk_slabs) = 'array' AND jsonb_array_length(v_bulk_slabs) > 0 THEN
          v_best_slab_min := 0;
          FOR v_slab IN SELECT * FROM jsonb_array_elements(v_bulk_slabs) LOOP
            BEGIN
              v_slab_min := (v_slab->>'min_qty')::integer;
              v_slab_price := (v_slab->>'unit_price')::numeric;
            EXCEPTION WHEN OTHERS THEN
              CONTINUE;
            END;
            IF v_slab_min IS NOT NULL AND v_slab_price IS NOT NULL
              AND v_slab_min >= 2
              AND v_slab_min <= v_agg.total_qty
              AND v_slab_price > 0
              AND v_slab_price <= v_prod.price
              AND v_slab_min >= v_best_slab_min THEN
              v_best_slab_min := v_slab_min;
              v_unit_price := v_slab_price;
            END IF;
          END LOOP;
        END IF;
      END IF;

      v_db_subtotal := v_db_subtotal + round((v_unit_price * v_agg.total_qty)::numeric, 2);

      IF v_prod.sf_weight_grams IS NOT NULL AND v_prod.sf_weight_grams > 0 THEN
        v_unit_weight := v_prod.sf_weight_grams;
      ELSE
        v_name_weight_match := regexp_match(
          lower(coalesce(v_prod.name, '')),
          '(\d+(?:\.\d+)?)\s*(kg|kgs|kilogram|kilograms|g|gm|gms|gram|grams)\y'
        );
        IF v_name_weight_match IS NOT NULL THEN
          IF left(v_name_weight_match[2], 1) = 'k' THEN
            v_unit_weight := greatest(1, round((v_name_weight_match[1]::numeric) * 1000)::integer);
          ELSE
            v_unit_weight := greatest(1, round(v_name_weight_match[1]::numeric)::integer);
          END IF;
        ELSE
          v_unit_weight := v_default_product_weight;
        END IF;
      END IF;

      v_db_product_weight_grams := v_db_product_weight_grams + (v_unit_weight * v_agg.total_qty);

      -- Validate product dimensions (cm): either all 3 valid (0 < d <= 300) or all 3 null
      v_prod_dim_count :=
        (CASE WHEN v_prod.sf_length_cm IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN v_prod.sf_breadth_cm IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN v_prod.sf_height_cm IS NOT NULL THEN 1 ELSE 0 END);

      IF v_prod_dim_count IN (1, 2) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Incomplete package dimensions for %s.', v_prod.name);
      ELSIF v_prod_dim_count = 3 THEN
        IF v_prod.sf_length_cm <= 0 OR v_prod.sf_length_cm > 300
          OR v_prod.sf_breadth_cm <= 0 OR v_prod.sf_breadth_cm > 300
          OR v_prod.sf_height_cm <= 0 OR v_prod.sf_height_cm > 300 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Invalid package dimensions for %s.', v_prod.name);
        END IF;
        v_stacked_l := greatest(v_stacked_l, v_prod.sf_length_cm);
        v_stacked_b := greatest(v_stacked_b, v_prod.sf_breadth_cm);
        v_stacked_h := v_stacked_h + (v_prod.sf_height_cm * v_agg.total_qty);
      ELSE
        v_all_products_have_dims := false;
      END IF;

      IF v_prod.stock IS NOT NULL THEN
        IF v_prod.stock <= 0 OR v_prod.stock < v_agg.total_qty THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('Not enough stock for %s.', v_prod.name);
        END IF;
      END IF;
    END LOOP;

    v_db_subtotal := round(v_db_subtotal::numeric, 2);
    IF v_db_subtotal <> round(p_subtotal_amount::numeric, 2)
      OR v_db_subtotal <> round(v_intent.subtotal_amount::numeric, 2) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Order subtotal does not match current product prices.';
    END IF;

    -- Actual parcel weight verification
    v_db_total_weight_grams := v_db_product_weight_grams + v_db_packaging_weight_grams;
    IF coalesce(p_product_weight_grams, 0) > 0 AND p_product_weight_grams <> v_db_product_weight_grams THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Product weight mismatch with database product weights.';
    END IF;
    IF coalesce(p_packaging_weight_grams, 0) > 0 AND p_packaging_weight_grams <> v_db_packaging_weight_grams THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Packaging weight mismatch with server shipping settings.';
    END IF;
    IF coalesce(p_total_weight_grams, 0) > 0 AND p_total_weight_grams <> v_db_total_weight_grams THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Total parcel weight mismatch with server-calculated weight.';
    END IF;

    -- Volumetric weight (grams) using CEIL
    IF v_all_products_have_dims AND v_stacked_l > 0 AND v_stacked_b > 0 AND v_stacked_h > 0 THEN
      IF v_stacked_h > 3000 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Combined parcel height exceeds courier maximum.';
      END IF;
      v_dim_l := round(v_stacked_l::numeric, 2);
      v_dim_b := round(v_stacked_b::numeric, 2);
      v_dim_h := round(v_stacked_h::numeric, 2);
    ELSIF v_default_dim_count = 3 THEN
      v_dim_l := round(v_settings.default_package_length_cm::numeric, 2);
      v_dim_b := round(v_settings.default_package_breadth_cm::numeric, 2);
      v_dim_h := round(v_settings.default_package_height_cm::numeric, 2);
    ELSIF coalesce(v_settings.require_dimensions_for_checkout, false) IS TRUE THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Package dimensions are required for checkout.';
    END IF;

    IF v_dim_l IS NOT NULL AND v_dim_b IS NOT NULL AND v_dim_h IS NOT NULL THEN
      v_vol_raw_grams := ((v_dim_l * v_dim_b * v_dim_h) / v_vol_divisor::numeric) * 1000.0;
      IF v_vol_raw_grams <= 0 OR v_vol_raw_grams > 5000000 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Calculated volumetric weight is out of valid range.';
      END IF;
      v_db_volumetric_weight_grams := greatest(1, ceil(v_vol_raw_grams - 0.000000001)::integer);
    END IF;

    v_db_chargeable_weight_grams := greatest(
      v_db_total_weight_grams,
      coalesce(v_db_volumetric_weight_grams, 0)
    );

    IF p_shipping_details ? 'chargeable_weight_grams'
      AND nullif(btrim(p_shipping_details->>'chargeable_weight_grams'), '') IS NOT NULL THEN
      BEGIN
        v_claimed_chargeable := round((p_shipping_details->>'chargeable_weight_grams')::numeric)::integer;
      EXCEPTION
        WHEN invalid_text_representation THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Invalid chargeable weight metadata.';
      END;
      IF v_claimed_chargeable < v_db_chargeable_weight_grams THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Chargeable parcel weight is below server-calculated minimum.';
      END IF;
    END IF;

    IF p_shipping_details ? 'courier_charge_weight_grams'
      AND nullif(btrim(p_shipping_details->>'courier_charge_weight_grams'), '') IS NOT NULL THEN
      BEGIN
        v_courier_charge_weight := round((p_shipping_details->>'courier_charge_weight_grams')::numeric)::integer;
      EXCEPTION
        WHEN invalid_text_representation THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Invalid courier charge weight metadata.';
      END;
      IF v_courier_charge_weight + 5 < v_db_chargeable_weight_grams THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Courier billed weight is below server-calculated chargeable weight.';
      END IF;
    END IF;

    -- Validate coupon and/or server-verified promotional offer discount against sf_coupons & sf_payment_intents
    IF p_coupon_code IS NULL OR btrim(p_coupon_code) = '' THEN
      v_db_discount := round(coalesce(p_discount_amount, 0)::numeric, 2);
      -- Without a coupon code, a non-zero discount is accepted ONLY when it matches the server-authored
      -- payment intent (e.g. server-verified `sf_offers` promotion) and stays strictly below subtotal.
      IF v_db_discount > 0 AND (
        abs(round(v_intent.discount_amount::numeric, 2) - v_db_discount) > 0.01
        OR v_db_subtotal - v_db_discount <= 0
      ) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Discount amount does not match server-verified payment intent.';
      END IF;
    ELSE
      SELECT count(*) INTO v_coupon_count
      FROM public.sf_coupons
      WHERE upper(code) = upper(btrim(p_coupon_code));

      IF v_coupon_count > 1 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Duplicate coupon codes need to be corrected by the administrator.';
      END IF;

      SELECT * INTO v_coupon
      FROM public.sf_coupons
      WHERE upper(code) = upper(btrim(p_coupon_code))
      FOR UPDATE;

      IF NOT FOUND OR v_coupon.is_active IS NOT TRUE THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon is no longer active.';
      END IF;

      IF v_coupon.starts_at IS NOT NULL AND v_coupon.starts_at > now() THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon is not yet active.';
      END IF;

      IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= now() THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon has expired.';
      END IF;

      IF v_coupon.usage_limit IS NOT NULL AND coalesce(v_coupon.usage_count, 0) >= v_coupon.usage_limit THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon usage limit reached.';
      END IF;

      IF v_coupon.min_order_amount IS NOT NULL AND v_db_subtotal < v_coupon.min_order_amount THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Minimum order amount not met for this coupon.';
      END IF;

      IF v_coupon.discount_value IS NULL OR v_coupon.discount_value <= 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon discount configuration is invalid.';
      END IF;

      IF lower(coalesce(v_coupon.discount_type, '')) = 'percentage' THEN
        IF v_coupon.discount_value > 100 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon percentage is invalid.';
        END IF;
        v_max_coupon_discount := round(((v_db_subtotal * v_coupon.discount_value) / 100.0)::numeric, 2);
      ELSIF lower(coalesce(v_coupon.discount_type, '')) IN ('fixed', 'flat') THEN
        v_max_coupon_discount := least(v_db_subtotal, round(v_coupon.discount_value::numeric, 2));
      ELSE
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Unsupported coupon discount type.';
      END IF;

      IF v_coupon.max_discount IS NOT NULL THEN
        IF v_coupon.max_discount < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon maximum discount is invalid.';
        END IF;
        v_max_coupon_discount := least(v_max_coupon_discount, round(v_coupon.max_discount::numeric, 2));
      END IF;

      v_max_coupon_discount := round(least(v_db_subtotal, greatest(0::numeric, v_max_coupon_discount))::numeric, 2);
      v_db_discount := round(coalesce(p_discount_amount, 0)::numeric, 2);

      IF v_db_discount <= 0
        OR v_db_subtotal - v_db_discount <= 0
        OR (v_db_discount > v_max_coupon_discount + 0.01 AND abs(round(v_intent.discount_amount::numeric, 2) - v_db_discount) > 0.01) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Discount amount does not match server-calculated coupon discount.';
      END IF;
    END IF;

    IF abs(round(v_intent.discount_amount::numeric, 2) - v_db_discount) > 0.01 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Discount mismatch with server payment intent.';
    END IF;

    v_expected_total := round(
      (v_db_subtotal - v_db_discount + p_shipping_amount + v_expected_packaging_charge + v_cod_charge)::numeric,
      2
    );

    IF p_total_amount IS NULL
      OR p_total_amount <= 0
      OR round(p_total_amount::numeric, 2) <> v_expected_total THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Order total mismatch with subtotal, discount, and shipping charges.';
    END IF;

    -- PASS 2: All validations passed. Decrement stock & save order atomically.
    FOR v_agg IN
      SELECT
        CASE
          WHEN btrim(elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN lower(btrim(elem->>'id'))
          ELSE btrim(elem->>'id')
        END AS prod_id,
        sum((btrim(elem->>'quantity'))::integer)::integer AS total_qty
      FROM jsonb_array_elements(p_items) AS elem
      GROUP BY 1
      ORDER BY 1
    LOOP
      SELECT stock INTO v_current_stock
      FROM public.products
      WHERE id::text = v_agg.prod_id;

      IF v_current_stock IS NOT NULL THEN
        UPDATE public.products
        SET stock = v_current_stock - v_agg.total_qty
        WHERE id::text = v_agg.prod_id
          AND stock >= v_agg.total_qty;

        GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
        IF v_updated_rows <> 1 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Not enough stock to complete this order.';
        END IF;
      END IF;
    END LOOP;

    IF p_coupon_code IS NOT NULL AND btrim(p_coupon_code) <> '' THEN
      UPDATE public.sf_coupons
      SET usage_count = coalesce(usage_count, 0) + 1,
          updated_at = now()
      WHERE id = v_coupon.id
        AND (usage_limit IS NULL OR coalesce(usage_count, 0) < usage_limit);

      GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
      IF v_updated_rows <> 1 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Coupon usage limit reached.';
      END IF;
    END IF;

    INSERT INTO public.orders (
      user_id,
      customer_name,
      customer_mobile,
      customer_address,
      customer_city,
      customer_state,
      customer_pincode,
      items,
      subtotal_amount,
      discount_amount,
      coupon_code,
      shipping_amount,
      product_weight_grams,
      packaging_weight_grams,
      total_weight_grams,
      pickup_pincode,
      destination_pincode,
      shipping_zone,
      shipping_details,
      total_amount,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      payment_status,
      order_status
    )
    VALUES (
      p_user_id,
      p_customer_name,
      p_customer_mobile,
      p_address,
      p_city,
      p_state,
      p_pincode,
      p_items,
      v_db_subtotal,
      v_db_discount,
      nullif(btrim(coalesce(p_coupon_code, '')), ''),
      round(p_shipping_amount::numeric, 2),
      v_db_product_weight_grams,
      v_db_packaging_weight_grams,
      v_db_total_weight_grams,
      p_pickup_pincode,
      v_dest_pincode,
      p_shipping_zone,
      p_shipping_details,
      v_expected_total,
      p_razorpay_order_id,
      p_razorpay_payment_id,
      p_razorpay_signature,
      'paid',
      'confirmed'
    )
    RETURNING * INTO v_order;

    UPDATE public.sf_payment_intents
    SET status = 'completed',
        razorpay_payment_id = p_razorpay_payment_id,
        order_id = v_order.id::text,
        last_error = NULL,
        updated_at = now()
    WHERE razorpay_order_id = p_razorpay_order_id;

    RETURN jsonb_build_object(
      'success', true,
      'duplicate', false,
      'order', to_jsonb(v_order)
    );
  EXCEPTION
    WHEN unique_violation THEN
      SELECT * INTO v_existing
      FROM public.orders
      WHERE razorpay_payment_id = p_razorpay_payment_id
      LIMIT 1;

      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', true,
          'duplicate', true,
          'order', to_jsonb(v_existing)
        );
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'error', sqlerrm
      );
    WHEN OTHERS THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', sqlerrm
      );
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.sf_record_paid_order_with_shipping(
  text, text, text, text, text, text, jsonb, numeric, text, text, text,
  uuid, numeric, numeric, text, numeric, integer, integer, integer,
  text, text, text, jsonb
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sf_record_paid_order_with_shipping(
  text, text, text, text, text, text, jsonb, numeric, text, text, text,
  uuid, numeric, numeric, text, numeric, integer, integer, integer,
  text, text, text, jsonb
) TO service_role;


-- =============================================================================
-- POST-MIGRATION READ-ONLY VERIFICATION QUERIES (run separately after COMMIT):
--
-- 1. Confirm sf_record_paid_order_with_shipping exists with 23 args & service_role only:
--    SELECT p.proname, p.pronargs, p.prosecdef, pg_get_function_identity_arguments(p.oid)
--    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public' AND p.proname IN (
--      'sf_record_paid_order_with_shipping',
--      'sf_record_paid_order_and_decrement_stock'
--    );
--
-- 2. Confirm orders shipping columns & supporting tables exist:
--    SELECT table_name FROM information_schema.tables
--    WHERE table_schema = 'public'
--      AND table_name IN ('sf_shipping_settings', 'sf_payment_intents', 'sf_razorpay_webhook_events');
--
--    SELECT column_name, data_type FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'orders'
--      AND column_name IN ('shipping_amount', 'total_weight_grams', 'destination_pincode', 'shipping_details');
-- =============================================================================

-- ----------------------------------------------------------------------------
-- SECTION 12 — Hybrid Commission, Seller Pricing Submissions, Price History & Order Alerts (20261128)
-- ----------------------------------------------------------------------------
-- ============================================================================
-- SWAMY FOODS — Hybrid Marketplace Commission, Profit Management,
--               Seller Price Submission / Admin Final Price List &
--               Real-Time Business Partner Order Alerts
-- Migration: 20261128_hybrid_commission_pricing_order_alerts.sql
--
-- SAFETY GUARANTEES:
-- - STRICTLY ADDITIVE & IDEMPOTENT (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS).
-- - ZERO destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE).
-- - Reuses existing tables (`sf_commission_settings`, `sf_partners`, `categories`,
--   `products`, `sf_coupons`, `orders`, `sf_seller_suborders`, `sf_partner_settlements`,
--   `sf_audit_events`, `sf_notification_events`) without duplicating features.
-- - Enforces strict Row Level Security (RLS) and least-privilege grants (`PUBLIC`
--   and `anon` revoked on every financial/pricing/alert table; `service_role` server-only).
-- - Does NOT overwrite existing live Admin commission rates (`ON CONFLICT DO NOTHING`).
-- - LOCAL MIGRATION FILE ONLY — review verification queries before applying in Supabase.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. EXTEND `public.sf_commission_settings` (Global Commission & Pricing Policy)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sf_commission_settings
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS commission_on_shipping BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS default_pricing_model TEXT NOT NULL DEFAULT 'commission',
  ADD COLUMN IF NOT EXISTS settlement_hold_days INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS require_delivery_for_settlement BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS allow_settlement_with_pending_refund BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_commission_settings_pricing_model_check'
  ) THEN
    ALTER TABLE public.sf_commission_settings
      ADD CONSTRAINT sf_commission_settings_pricing_model_check
      CHECK (default_pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END $$;

INSERT INTO public.sf_commission_settings (
  id,
  default_commission_pct,
  settlement_schedule,
  min_settlement_amount,
  deduct_refunds,
  adjust_cancellations,
  commission_on_shipping,
  default_pricing_model,
  settlement_hold_days,
  require_delivery_for_settlement,
  allow_settlement_with_pending_refund
)
VALUES (
  'default',
  10.00,
  'weekly',
  500.00,
  true,
  true,
  false,
  'commission',
  0,
  true,
  false
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. EXTEND `public.sf_partners` & `public.categories` (Hybrid Rules & Models)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sf_partners
  ADD COLUMN IF NOT EXISTS commission_override_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_partners_pricing_model_check'
  ) THEN
    ALTER TABLE public.sf_partners
      ADD CONSTRAINT sf_partners_pricing_model_check
      CHECK (pricing_model IS NULL OR pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END $$;

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS commission_rate_pct NUMERIC(5,2) NULL,
  ADD COLUMN IF NOT EXISTS commission_rule_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'categories_pricing_model_check'
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_pricing_model_check
      CHECK (pricing_model IS NULL OR pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. EXTEND `public.sf_coupons` (Seller-Funded vs Platform-Funded Discounts)
-- ----------------------------------------------------------------------------
ALTER TABLE public.sf_coupons
  ADD COLUMN IF NOT EXISTS funding_source TEXT NOT NULL DEFAULT 'platform';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_coupons_funding_source_check'
  ) THEN
    ALTER TABLE public.sf_coupons
      ADD CONSTRAINT sf_coupons_funding_source_check
      CHECK (funding_source IN ('platform', 'seller'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. EXTEND `public.products` (Agreed Seller Payout & Approved Pricing Terms)
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NOT NULL DEFAULT 'commission',
  ADD COLUMN IF NOT EXISTS agreed_seller_payout NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS min_acceptable_payout NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS manufacturing_cost NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS seller_suggested_price NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS packaging_type TEXT NULL,
  ADD COLUMN IF NOT EXISTS prep_dispatch_hours INTEGER NULL,
  ADD COLUMN IF NOT EXISTS active_price_submission_id UUID NULL,
  ADD COLUMN IF NOT EXISTS price_approved_by_seller_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS price_approved_by_admin_at TIMESTAMPTZ NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_pricing_model_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_pricing_model_check
      CHECK (pricing_model IN ('commission', 'admin_final_price'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. EXTEND `public.orders` & `public.sf_seller_suborders` (Immutable Snapshots
--    & Order Acceptance Workflow)
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS seller_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gateway_fee_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_snapshot JSONB NULL;

ALTER TABLE public.sf_seller_suborders
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NOT NULL DEFAULT 'commission',
  ADD COLUMN IF NOT EXISTS agreed_seller_payout_total NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS platform_margin_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS seller_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_funded_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS eligible_commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_rule_source TEXT NOT NULL DEFAULT 'global_default',
  ADD COLUMN IF NOT EXISTS commission_rule_label TEXT NULL,
  ADD COLUMN IF NOT EXISTS gateway_fee_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refund_adjustment_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_refund_adjustment NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS settlement_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS settlement_id UUID NULL,
  ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS commission_snapshot_json JSONB NULL,
  ADD COLUMN IF NOT EXISTS acceptance_status TEXT NOT NULL DEFAULT 'pending_acceptance',
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS acceptance_deadline_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS escalated_to_admin_at TIMESTAMPTZ NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_seller_suborders_settlement_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_settlement_status_check
      CHECK (settlement_status IN ('pending', 'eligible', 'processing', 'paid', 'failed', 'reversed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_seller_suborders_acceptance_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_acceptance_status_check
      CHECK (acceptance_status IN ('pending_acceptance', 'accepted', 'rejected', 'expired', 'escalated', 'cancelled'));
  END IF;

  -- Expand fulfillment_status check if the legacy constraint exists
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_seller_suborders_fulfillment_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      DROP CONSTRAINT sf_seller_suborders_fulfillment_status_check;
  END IF;

  ALTER TABLE public.sf_seller_suborders
    ADD CONSTRAINT sf_seller_suborders_fulfillment_status_check
    CHECK (
      fulfillment_status IN (
        'pending_acceptance', 'accepted', 'rejected', 'preparing',
        'confirmed', 'processing', 'packed', 'ready_to_ship',
        'shipped', 'out_for_delivery', 'delivered', 'cancelled'
      )
    );
END $$;

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_seller_settlement
  ON public.sf_seller_suborders (seller_user_id, settlement_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_acceptance
  ON public.sf_seller_suborders (seller_user_id, acceptance_status, acceptance_deadline_at);

-- ----------------------------------------------------------------------------
-- 6. EXTEND `public.sf_partner_settlements` + DUPLICATE SETTLEMENT LOCK TABLE
-- ----------------------------------------------------------------------------
ALTER TABLE public.sf_partner_settlements
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL,
  ADD COLUMN IF NOT EXISTS payout_provider TEXT NULL,
  ADD COLUMN IF NOT EXISTS provider_evidence JSONB NULL,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS suborder_ids UUID[] NULL,
  ADD COLUMN IF NOT EXISTS seller_funded_discounts NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_funded_discounts NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gateway_fees NUMERIC(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sf_partner_settlements_status_check'
  ) THEN
    ALTER TABLE public.sf_partner_settlements
      DROP CONSTRAINT sf_partner_settlements_status_check;
  END IF;

  ALTER TABLE public.sf_partner_settlements
    ADD CONSTRAINT sf_partner_settlements_status_check
    CHECK (
      status IN (
        'pending', 'eligible', 'processing', 'paid', 'failed', 'reversed',
        'draft', 'pending_approval', 'approved', 'on_hold', 'cancelled'
      )
    );
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_partner_settlements_idempotency_key
  ON public.sf_partner_settlements (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.sf_settlement_suborder_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id UUID NOT NULL REFERENCES public.sf_partner_settlements(id) ON DELETE CASCADE,
  suborder_id UUID NOT NULL REFERENCES public.sf_seller_suborders(id) ON DELETE RESTRICT,
  partner_user_id UUID NOT NULL,
  locked_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (suborder_id)
);

ALTER TABLE public.sf_settlement_suborder_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_settlement_suborder_links FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_settlement_suborder_links FROM anon;
REVOKE ALL ON TABLE public.sf_settlement_suborder_links FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_settlement_suborder_links TO service_role;

-- ----------------------------------------------------------------------------
-- 7. IMMUTABLE COMMISSION AUDIT HISTORY (`public.sf_commission_history`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_commission_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('global', 'category', 'seller')),
  scope_id TEXT NOT NULL,
  scope_label TEXT NOT NULL,
  actor_id UUID NOT NULL,
  actor_email TEXT NULL,
  old_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_commission_history_created_at
  ON public.sf_commission_history (created_at DESC);

ALTER TABLE public.sf_commission_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_commission_history FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_commission_history FROM anon;
REVOKE ALL ON TABLE public.sf_commission_history FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_commission_history TO service_role;

-- ----------------------------------------------------------------------------
-- 8. DATABASE-BACKED ADMIN PRICING & ALERT CONTROLS (`sf_marketplace_policy_controls`)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_marketplace_policy_controls (
  policy_key TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('pricing_modes', 'commercial_models', 'order_alerts')),
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  numeric_value NUMERIC(12,2) NULL,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID NULL,
  updated_by_email TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.sf_marketplace_policy_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_marketplace_policy_controls FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_marketplace_policy_controls FROM anon;
REVOKE ALL ON TABLE public.sf_marketplace_policy_controls FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_marketplace_policy_controls TO service_role;

INSERT INTO public.sf_marketplace_policy_controls (policy_key, category, label, description, is_enabled, numeric_value)
VALUES
  ('seller_suggested_price_mode', 'pricing_modes', 'Seller Suggested Price Mode', 'Allow Sellers to submit suggested customer selling prices.', true, NULL),
  ('admin_final_price_list_mode', 'pricing_modes', 'Admin Final Price List Mode', 'Allow Admin to prepare final customer-facing price list.', true, NULL),
  ('seller_approval_required', 'pricing_modes', 'Seller Approval Required', 'Require explicit Seller approval before publishing revised prices.', true, NULL),
  ('automatic_price_updates', 'pricing_modes', 'Automatic Price Updates', 'Keep OFF by default; never violates Seller-approved payouts.', false, NULL),
  ('minimum_seller_payout_protection', 'pricing_modes', 'Minimum Seller Payout Protection', 'Permanently protects Seller minimum payout agreements.', true, NULL),
  ('platform_margin_validation', 'pricing_modes', 'Platform Margin Validation', 'Blocks negative platform margins without explicit Admin authorization.', true, NULL),
  ('seller_price_submission_enabled', 'commercial_models', 'Seller Price Submission', 'Allow Sellers to submit and update product price lists.', true, NULL),
  ('admin_price_review_enabled', 'commercial_models', 'Admin Price Review', 'Allow Admin to review price submissions and propose prices.', true, NULL),
  ('seller_price_approval_enabled', 'commercial_models', 'Seller Price Approval', 'Allow Sellers to approve or reject Admin price proposals.', true, NULL),
  ('commission_model_enabled', 'commercial_models', 'Commission Model', 'Enable Hybrid Commission Model (Model 1).', true, NULL),
  ('admin_final_price_model_enabled', 'commercial_models', 'Admin Final Price Model', 'Enable Agreed Seller Payout / Admin Final Price Model (Model 2).', true, NULL),
  ('new_order_sound_enabled', 'order_alerts', 'New Order Sound', 'Play audible alert sound in Partner Dashboard on pending orders.', true, NULL),
  ('reminder_frequency_seconds', 'order_alerts', 'Reminder Frequency', 'Seconds between repeating sound reminders.', true, 30),
  ('web_push_notifications_enabled', 'order_alerts', 'Web Push Notifications', 'Enable background Web Push notifications where supported.', true, NULL),
  ('order_acceptance_timeout_minutes', 'order_alerts', 'Order Acceptance Timeout', 'Minutes before unaccepted partner orders escalate to Admin.', true, 15),
  ('admin_escalation_alerts_enabled', 'order_alerts', 'Admin Escalation Alerts', 'Alert Admin on acceptance timeouts or Seller rejections.', true, NULL)
ON CONFLICT (policy_key) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 9. SELLER PRICE SUBMISSIONS & REVISION HISTORY (Modules A1–A6)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_seller_price_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_user_id UUID NOT NULL,
  seller_business_name TEXT NOT NULL DEFAULT '',
  product_id UUID NULL,
  product_name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  variant_label TEXT NOT NULL DEFAULT '',
  weight_grams INTEGER NOT NULL CHECK (weight_grams > 0),
  packaging_type TEXT NOT NULL DEFAULT 'regular',
  image_url TEXT NULL,
  manufacturing_cost NUMERIC(12,2) NOT NULL CHECK (manufacturing_cost >= 0),
  min_acceptable_payout NUMERIC(12,2) NOT NULL CHECK (min_acceptable_payout > 0),
  seller_suggested_price NUMERIC(12,2) NOT NULL CHECK (seller_suggested_price > 0),
  available_stock INTEGER NOT NULL DEFAULT 0 CHECK (available_stock >= 0),
  prep_dispatch_hours INTEGER NOT NULL DEFAULT 24 CHECK (prep_dispatch_hours > 0),
  pricing_model TEXT NOT NULL DEFAULT 'admin_final_price' CHECK (pricing_model IN ('commission', 'admin_final_price')),
  admin_proposed_price NUMERIC(12,2) NULL,
  admin_proposed_seller_payout NUMERIC(12,2) NULL,
  applied_commission_pct NUMERIC(5,2) NULL,
  estimated_platform_margin NUMERIC(12,2) NULL,
  estimated_shipping_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_cost_assumptions NUMERIC(12,2) NOT NULL DEFAULT 0,
  estimated_gateway_fee NUMERIC(12,2) NOT NULL DEFAULT 0,
  estimated_platform_contribution NUMERIC(12,2) NULL,
  deductions_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  negative_margin_authorized BOOLEAN NOT NULL DEFAULT false,
  negative_margin_reason TEXT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (
    status IN (
      'draft', 'submitted', 'under_review', 'proposal_sent',
      'seller_approved', 'seller_rejected', 'admin_rejected', 'published'
    )
  ),
  admin_notes TEXT NULL,
  seller_notes TEXT NULL,
  reviewed_by UUID NULL,
  reviewed_at TIMESTAMPTZ NULL,
  seller_responded_at TIMESTAMPTZ NULL,
  approved_terms_snapshot JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_seller_price_submissions_seller
  ON public.sf_seller_price_submissions (seller_user_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_seller_price_submissions_status
  ON public.sf_seller_price_submissions (status, updated_at DESC);

ALTER TABLE public.sf_seller_price_submissions ENABLE ROW LEVEL SECURITY;
-- [CANDIDATE FIX] Revoke ALL from PUBLIC, anon, authenticated before least-privilege SELECT
REVOKE ALL ON TABLE public.sf_seller_price_submissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_seller_price_submissions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_seller_price_submissions TO service_role;

DO $$
BEGIN
  DROP POLICY IF EXISTS sf_seller_price_submissions_seller_select_own ON public.sf_seller_price_submissions;
  CREATE POLICY sf_seller_price_submissions_seller_select_own
    ON public.sf_seller_price_submissions
    FOR SELECT TO authenticated
    USING (
      seller_user_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.sf_profiles p
        WHERE p.user_id = auth.uid()
          AND p.is_active = true
      )
      AND EXISTS (
        SELECT 1 FROM public.sf_partners sp
        WHERE sp.user_id = auth.uid()
          AND sp.status = 'approved'
          AND sp.allow_login = true
      )
    );
END $$;

CREATE TABLE IF NOT EXISTS public.sf_price_revision_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id UUID NOT NULL REFERENCES public.sf_seller_price_submissions(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('business_partner', 'admin')),
  action TEXT NOT NULL,
  previous_status TEXT NULL,
  new_status TEXT NOT NULL,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_price_revision_history_submission
  ON public.sf_price_revision_history (submission_id, created_at DESC);

ALTER TABLE public.sf_price_revision_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_price_revision_history FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_price_revision_history FROM anon;
REVOKE ALL ON TABLE public.sf_price_revision_history FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_price_revision_history TO service_role;

-- ----------------------------------------------------------------------------
-- 10. REAL-TIME PARTNER & ADMIN ORDER ALERTS + WEB PUSH SUBSCRIPTIONS (Module B)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_order_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  order_id TEXT NOT NULL,
  suborder_id UUID NULL REFERENCES public.sf_seller_suborders(id) ON DELETE SET NULL,
  recipient_user_id UUID NULL,
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('partner', 'admin')),
  alert_type TEXT NOT NULL CHECK (
    alert_type IN ('new_order', 'acceptance_timeout_escalation', 'order_rejected')
  ),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'viewed', 'acknowledged', 'stopped', 'escalated')
  ),
  title TEXT NOT NULL,
  safe_summary TEXT NOT NULL,
  target_url TEXT NOT NULL DEFAULT '/partner',
  item_count INTEGER NOT NULL DEFAULT 0,
  subtotal_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  acceptance_deadline_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  viewed_at TIMESTAMPTZ NULL,
  accepted_at TIMESTAMPTZ NULL,
  rejected_at TIMESTAMPTZ NULL,
  stopped_at TIMESTAMPTZ NULL,
  reminder_count INTEGER NOT NULL DEFAULT 0,
  last_reminder_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_order_alerts_recipient
  ON public.sf_partner_order_alerts (recipient_user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partner_order_alerts_order
  ON public.sf_partner_order_alerts (order_id, recipient_role);

ALTER TABLE public.sf_partner_order_alerts ENABLE ROW LEVEL SECURITY;
-- [CANDIDATE FIX] Revoke ALL from PUBLIC, anon, authenticated before least-privilege SELECT
REVOKE ALL ON TABLE public.sf_partner_order_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partner_order_alerts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_order_alerts TO service_role;

DO $$
BEGIN
  -- Partner Realtime subscription (PartnerOrderAlertBar) requires SELECT for approved active partners only;
  -- suspended/rejected/inactive sellers receive zero rows and zero Realtime events.
  DROP POLICY IF EXISTS sf_partner_order_alerts_partner_select_own ON public.sf_partner_order_alerts;
  CREATE POLICY sf_partner_order_alerts_partner_select_own
    ON public.sf_partner_order_alerts
    FOR SELECT TO authenticated
    USING (
      recipient_role = 'partner'
      AND recipient_user_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.sf_profiles p
        WHERE p.user_id = auth.uid()
          AND p.is_active = true
      )
      AND EXISTS (
        SELECT 1 FROM public.sf_partners sp
        WHERE sp.user_id = auth.uid()
          AND sp.status = 'approved'
          AND sp.allow_login = true
      )
    );
END $$;

-- Enable Supabase Realtime replication safely if publication exists (privilege-safe subtransaction)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'sf_partner_order_alerts'
    ) THEN
      BEGIN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.sf_partner_order_alerts;
      EXCEPTION
        WHEN insufficient_privilege THEN
          RAISE NOTICE '[SECTION 12] Insufficient privileges to alter publication supabase_realtime; enable Realtime for public.sf_partner_order_alerts via Supabase Dashboard -> Database -> Replication.';
      END;
    END IF;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.sf_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('business_partner', 'admin')),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_secret TEXT NOT NULL,
  user_agent TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sf_push_subscriptions_user
  ON public.sf_push_subscriptions (user_id, is_active);

ALTER TABLE public.sf_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sf_push_subscriptions FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_push_subscriptions FROM anon;
REVOKE ALL ON TABLE public.sf_push_subscriptions FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_push_subscriptions TO service_role;


-- ============================================================================
-- READ-ONLY VERIFICATION QUERIES (Run AFTER applying migration in Supabase)
-- ============================================================================
-- SELECT table_name, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public'
--     AND table_name IN (
--       'sf_commission_history',
--       'sf_settlement_suborder_links',
--       'sf_marketplace_policy_controls',
--       'sf_seller_price_submissions',
--       'sf_price_revision_history',
--       'sf_partner_order_alerts',
--       'sf_push_subscriptions'
--     );
--
-- SELECT policy_key, category, is_enabled, numeric_value
--   FROM public.sf_marketplace_policy_controls
--   ORDER BY category, policy_key;
--
-- SELECT column_name, data_type FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'sf_seller_suborders'
--   ORDER BY ordinal_position;
--
-- ============================================================================
-- SAFE ROLLBACK NOTES (NON-DESTRUCTIVE):
-- - All columns added to existing tables have safe defaults and can remain unused
--   without affecting live Madugula Halwa orders or Razorpay checkout.
-- - To pause new workflows immediately without dropping tables, toggle switches OFF
--   in `/admin/control-center` (persisted in `sf_marketplace_policy_controls`).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECTION 13 — Partner KYC Private Storage, Activity Ledger & Admin/Partner Notifications (20261129, conflict-free)
-- ----------------------------------------------------------------------------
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
  USING (
    auth.uid() = partner_user_id
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.is_active = true
    )
    AND EXISTS (
      SELECT 1 FROM public.sf_partners sp
      WHERE sp.user_id = auth.uid()
        AND sp.status <> 'suspended'
        AND sp.allow_document_submission = true
    )
  );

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

-- [CANDIDATE FIX] Explicit least-privilege grants on public.sf_partner_documents
REVOKE ALL ON TABLE public.sf_partner_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partner_documents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_documents TO service_role;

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
-- [CANDIDATE FIX] Privilege-safe private KYC bucket upsert & storage.objects policy cleanup.
-- Uses PL/pgSQL subtransactions so role ownership differences (supabase_storage_admin vs postgres)
-- never abort the atomic transaction; verify bucket & policies via verify.sql Checks 4A/4B.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    BEGIN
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
    EXCEPTION
      WHEN insufficient_privilege THEN
        RAISE NOTICE '[SECTION 13] Insufficient privileges to upsert storage.buckets for sf-partner-kyc-private; create/verify private bucket (public=false, 5MB, pdf/jpeg/png) in Supabase Dashboard -> Storage.';
    END;
  ELSE
    RAISE NOTICE '[SECTION 13] storage.buckets relation not found; skipping private KYC bucket upsert.';
  END IF;

  IF to_regclass('storage.objects') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM pg_policies
      WHERE schemaname = 'storage'
        AND tablename = 'objects'
        AND policyname = 'Public read sf-partner-kyc-private'
    ) THEN
      BEGIN
        DROP POLICY IF EXISTS "Public read sf-partner-kyc-private" ON storage.objects;
      EXCEPTION
        WHEN insufficient_privilege THEN
          RAISE NOTICE '[SECTION 13] Insufficient privileges to drop policy "Public read sf-partner-kyc-private" on storage.objects; remove it manually in Supabase Dashboard -> Storage -> Policies before allowing KYC uploads.';
      END;
    END IF;
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- SECTION 14 — Complete 46 Feature Controls Sync (20261130)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS — Complete 46 Feature Switches Installation, Grants, RLS &
-- Audit Ledger State Synchronization
--
-- Migration: 20261130_feature_controls_complete_46_sync.sql
-- Safety Rules:
--   * Strictly additive & idempotent (safe to run even if 20261125 / 20261126
--     were already partially or fully applied)
--   * Zero destructive DDL (no table removal or truncation)
--   * Replays any latest `feature_control_updated` entries from `sf_audit_events`
--     into `public.sf_feature_controls` so ZERO switch changes are lost
--   * Explicitly grants `service_role` and reloads PostgREST schema cache
-- =============================================================================


-- 1. Ensure `public.sf_feature_controls` exists with all required columns
-- [CONSOLIDATED] public.sf_feature_controls already created above; additive ALTER TABLE statements below remain active.

ALTER TABLE public.sf_feature_controls
  ADD COLUMN IF NOT EXISTS config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_by UUID NULL,
  ADD COLUMN IF NOT EXISTS updated_by_email TEXT NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_sf_feature_controls_category
  ON public.sf_feature_controls (category, control_key);

ALTER TABLE public.sf_feature_controls ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'sf_feature_controls'
      AND policyname = 'sf_feature_controls_admin_all'
  ) THEN
    CREATE POLICY sf_feature_controls_admin_all
      ON public.sf_feature_controls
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
  END IF;
END $$;

REVOKE ALL ON TABLE public.sf_feature_controls FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.sf_feature_controls TO authenticated;
GRANT ALL ON TABLE public.sf_feature_controls TO service_role;

-- 2. Idempotently seed ALL 46 centralized Admin ON/OFF feature switches
INSERT INTO public.sf_feature_controls (control_key, category, label, description, is_enabled)
VALUES
  -- Marketplace (13)
  ('marketplace_enabled', 'marketplace', 'Multi-Vendor Marketplace Mode', 'Master switch for the Business Partner marketplace across registration, login, submissions, and sales.', true),
  ('partner_registration_enabled', 'marketplace', 'Partner Registration', 'Allow new food makers & businesses to submit partner onboarding applications with KYC documents.', true),
  ('partner_login_enabled', 'marketplace', 'Partner Dashboard Login', 'Allow approved Business Partners to access the Partner Portal.', true),
  ('partner_product_submission_enabled', 'marketplace', 'Partner Product Submission', 'Allow approved partners to submit products for Admin review.', true),
  ('partner_product_approval_required', 'marketplace', 'Partner Product Approval Gate', 'Require explicit Admin approval before newly submitted partner products become publicly visible.', true),
  ('partner_product_sales_enabled', 'marketplace', 'Partner Product Sales', 'Allow approved partner products in LIVE categories to be purchased by customers.', false),
  ('multi_seller_cart_enabled', 'marketplace', 'Multiple Seller Cart Checkout', 'Allow customers to checkout items from multiple Business Partners in one order with isolated seller suborders.', true),
  ('bulk_quantity_buying_enabled', 'marketplace', 'Bulk Quantity Buying', 'Allow customers to order bulk quantities directly from SWAMY FOODS and approved Business Partners.', true),
  ('bulk_price_slabs_enabled', 'marketplace', 'Bulk Price Slabs & Quantity Discounts', 'Apply server-verified bulk quantity slab pricing when configured on products.', true),
  ('platform_commission_enabled', 'marketplace', 'Platform Commission Calculation', 'Compute and record platform commission on Business Partner orders according to configured rates.', true),
  ('partner_auto_approval_enabled', 'marketplace', 'Partner Auto-Approval', 'Recommended OFF. Keep manual Admin review required for new partner applications.', false),
  ('partner_settlements_enabled', 'marketplace', 'Partner Settlements Ledger', 'Enable Admin commission & settlement ledger tracking (manual Admin release only).', true),
  ('partner_notifications_enabled', 'marketplace', 'Partner Notifications', 'Send operational notifications to partners on KYC status, product approvals, and orders.', true),

  -- Storefront & Customer (10)
  ('customer_registration_enabled', 'storefront', 'Customer Registration', 'Allow new customers (household and bulk buyers) to create accounts.', true),
  ('new_orders_enabled', 'storefront', 'Accept New Customer Orders', 'Master switch for customer checkout and new order placement.', true),
  ('gift_boxes_enabled', 'storefront', 'Gift Boxes Showcase', 'Display Madugula Halwa festive gift boxes on storefront.', true),
  ('custom_gift_boxes_enabled', 'storefront', 'Build Your Own Gift Box', 'Enable custom gift box builder and authoritative server-side verification.', true),
  ('reviews_enabled', 'storefront', 'Customer Reviews', 'Display verified reviews and allow new customer reviews.', true),
  ('video_reviews_enabled', 'storefront', 'Customer Video Reviews', 'Display Admin-approved customer video reviews on the homepage.', true),
  ('offers_enabled', 'storefront', 'Special Offers & Festival Banners', 'Apply and display active promotional offers configured by Admin.', true),
  ('coupons_enabled', 'storefront', 'Coupons & Promo Codes', 'Allow customers to validate and apply active coupons (e.g. MADUGULAHALWA) at checkout.', true),
  ('referral_program_enabled', 'storefront', 'Referral Programmes', 'Enable customer referral codes and reward tracking when configured by Admin.', false),
  ('newsletter_enabled', 'storefront', 'Newsletter Subscription', 'Allow visitors to subscribe for fresh Madugula Halwa batch updates & festival offers.', true),

  -- Payments & Refunds (6)
  ('razorpay_enabled', 'payments_refunds', 'Razorpay Online Payments', 'Accept prepaid customer payments via LIVE Razorpay Checkout.', true),
  ('cod_enabled', 'payments_refunds', 'Cash on Delivery (COD)', 'Allow Cash on Delivery payment option when also enabled in shipping settings.', false),
  ('refund_automation_enabled', 'payments_refunds', 'Automated Refund Initiation', 'Automatically initiate Razorpay refunds for eligible pre-dispatch cancellations & failed saves.', true),
  ('customer_cancellation_enabled', 'payments_refunds', 'Customer Pre-Dispatch Cancellation', 'Allow signed-in customers to cancel paid orders before dispatch.', true),
  ('partial_refunds_enabled', 'payments_refunds', 'Admin Partial Refunds', 'Allow Admin to issue verified partial refunds via Razorpay.', true),
  ('refund_auto_retry_enabled', 'payments_refunds', 'Failed Refund Retry Tool', 'Allow Admin to retry failed Razorpay refunds safely using the original idempotency key.', true),

  -- Shipping (5)
  ('shipping_module_enabled', 'shipping', 'Shipping & PIN Code Quotes', 'Enable live shipping calculation and PIN code serviceability verification.', true),
  ('shiprocket_enabled', 'shipping', 'Shiprocket Live Courier API', 'Fetch real-time courier rates and shipment dispatch workflows from Shiprocket.', true),
  ('gift_packaging_enabled', 'shipping', 'Gift Packaging Option', 'Allow customers to choose festive gift box packaging at checkout.', true),
  ('free_shipping_campaigns_enabled', 'shipping', 'Free Shipping Campaigns', 'Keep OFF by default for production loss prevention unless an explicit campaign is active.', false),
  ('shipping_fallback_enabled', 'shipping', 'Shipping Rate Fallback', 'Keep OFF in production so checkout uses verified live courier pricing only.', false),

  -- Notifications (12)
  ('notifications_email_enabled', 'notifications', 'Email Notifications Channel', 'Dispatch transactional emails when RESEND_API_KEY and NOTIFICATION_FROM_EMAIL are configured.', true),
  ('notifications_sms_enabled', 'notifications', 'SMS Notifications Channel', 'Enable SMS channel when an SMS provider is configured.', false),
  ('notifications_whatsapp_enabled', 'notifications', 'WhatsApp Notifications Channel', 'Enable WhatsApp channel when a WhatsApp provider is configured.', false),
  ('notify_order_confirmation', 'notifications', 'Order Confirmation Alerts', 'Send notification when a paid order is confirmed.', true),
  ('notify_payment_confirmation', 'notifications', 'Payment Confirmation Alerts', 'Send notification on verified payment capture.', true),
  ('notify_payment_failure', 'notifications', 'Payment / Order Save Failure Alerts', 'Alert Admin immediately when a payment succeeds but order save fails.', true),
  ('notify_cancellation', 'notifications', 'Order Cancellation Alerts', 'Send notification when an order is cancelled.', true),
  ('notify_refund_updates', 'notifications', 'Refund Status Alerts', 'Send notification on refund initiation, processing, or failure.', true),
  ('notify_shipment_updates', 'notifications', 'Shipment & Tracking Alerts', 'Send notification when an order is shipped or updated.', true),
  ('notify_awb_generation', 'notifications', 'AWB Generation Alerts', 'Send notification when a courier AWB is assigned.', true),
  ('notify_out_for_delivery', 'notifications', 'Out for Delivery Alerts', 'Send notification when shipment is out for delivery.', true),
  ('notify_delivery_confirmation', 'notifications', 'Delivery Confirmation Alerts', 'Send notification when an order is delivered.', true)
ON CONFLICT (control_key) DO NOTHING;

-- 3. Synchronize any switch changes previously recorded in `sf_audit_events` (audit_ledger fallback)
--    so ZERO Admin toggle decisions are lost when promoting to the dedicated table.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'sf_audit_events'
  ) THEN
    UPDATE public.sf_feature_controls fc
    SET
      is_enabled = (latest.details->>'new_value')::boolean,
      updated_by = latest.user_id,
      updated_by_email = COALESCE(latest.details->>'actor_email', fc.updated_by_email),
      updated_at = COALESCE(latest.created_at, NOW())
    FROM (
      SELECT DISTINCT ON (COALESCE(details->>'control_key', details->>'entity_id'))
        COALESCE(details->>'control_key', details->>'entity_id') AS k,
        user_id,
        details,
        created_at
      FROM public.sf_audit_events
      WHERE event_type = 'feature_control_updated'
        AND jsonb_typeof(details->'new_value') = 'boolean'
      ORDER BY COALESCE(details->>'control_key', details->>'entity_id'), created_at DESC
    ) AS latest
    WHERE fc.control_key = latest.k
      AND latest.created_at > fc.updated_at;
  END IF;
END $$;


-- 4. [CANDIDATE] Single post-COMMIT NOTIFY pgrst, 'reload schema' executes after final COMMIT below.

-- ----------------------------------------------------------------------------
-- SECTION 15 — Referral Programme, Immutable Reward Ledger & Atomic Wallet RPCs (20261201)
-- ----------------------------------------------------------------------------
-- =============================================================================
-- SWAMY FOODS — COMPLETE REFERRAL PROGRAMME & STORE CREDIT REWARDS WALLET
--
-- Migration: 20261201_referral_programme_rewards_wallet.sql
--
-- IMPORTANT: PREPARE FOR REVIEW ONLY — DO NOT EXECUTE AUTOMATICALLY ON PRODUCTION.
--
-- Safety & Architecture Guarantees:
--   * Strictly additive & idempotent (IF NOT EXISTS / ON CONFLICT DO NOTHING)
--   * Zero destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE)
--   * Preserves all existing tables, profiles, partners, orders, Razorpay LIVE,
--     Shiprocket LIVE, coupons, and Seller commission / settlement accounting
--   * Uses integer paise (BIGINT) for exact financial math alongside rupees
--   * Immutable append-only transaction ledger (public.sf_reward_ledger)
--   * Atomic row-locked checkout reservations (sf_reserve_reward_balance RPC)
--   * Strict Row Level Security (RLS): users can ONLY read their own records;
--     direct client writes to balances, ledger rows, or referral ownership are
--     strictly prohibited; all mutations run server-side via service_role.
--
-- Rollback Considerations:
--   * Because this migration is strictly additive, rolling back before production
--     traffic only requires disabling the programme in sf_referral_settings
--     (setting customer_referral_enabled / partner_referral_enabled /
--     retailer_referral_enabled = false). Do NOT drop ledger tables once real
--     customer store credit liability exists; archive or pause instead.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. ADMIN-CONFIGURED REFERRAL PROGRAMME SETTINGS (public.sf_referral_settings)
--    Singleton row (id = 'default'). All rules are database-backed.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_referral_settings (
  id TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  customer_referral_enabled BOOLEAN NOT NULL DEFAULT true,
  partner_referral_enabled BOOLEAN NOT NULL DEFAULT true,
  retailer_referral_enabled BOOLEAN NOT NULL DEFAULT true,
  referrer_bonus_paise BIGINT NOT NULL DEFAULT 10000 CHECK (referrer_bonus_paise >= 0),
  partner_referrer_bonus_paise BIGINT NULL CHECK (partner_referrer_bonus_paise IS NULL OR partner_referrer_bonus_paise >= 0),
  retailer_referrer_bonus_paise BIGINT NULL CHECK (retailer_referrer_bonus_paise IS NULL OR retailer_referrer_bonus_paise >= 0),
  welcome_discount_paise BIGINT NOT NULL DEFAULT 5000 CHECK (welcome_discount_paise >= 0),
  min_first_order_paise BIGINT NOT NULL DEFAULT 50000 CHECK (min_first_order_paise >= 0),
  max_referral_reward_paise BIGINT NOT NULL DEFAULT 50000 CHECK (max_referral_reward_paise >= 0),
  monthly_referral_reward_limit_paise BIGINT NOT NULL DEFAULT 500000 CHECK (monthly_referral_reward_limit_paise >= 0),
  reward_release_waiting_days INTEGER NOT NULL DEFAULT 7 CHECK (reward_release_waiting_days >= 0 AND reward_release_waiting_days <= 90),
  reward_expiry_days INTEGER NOT NULL DEFAULT 180 CHECK (reward_expiry_days >= 1 AND reward_expiry_days <= 730),
  max_redemption_per_order_paise BIGINT NOT NULL DEFAULT 50000 CHECK (max_redemption_per_order_paise >= 0),
  max_redemption_pct_of_order NUMERIC(5,2) NOT NULL DEFAULT 50.00 CHECK (max_redemption_pct_of_order >= 0 AND max_redemption_pct_of_order <= 100),
  eligible_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  program_starts_at TIMESTAMPTZ NULL,
  program_ends_at TIMESTAMPTZ NULL,
  updated_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.sf_referral_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.sf_referral_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_referral_settings_admin_all" ON public.sf_referral_settings;
CREATE POLICY "sf_referral_settings_admin_all"
  ON public.sf_referral_settings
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

REVOKE ALL ON TABLE public.sf_referral_settings FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_referral_settings FROM anon;
REVOKE ALL ON TABLE public.sf_referral_settings FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_referral_settings TO service_role;

-- -----------------------------------------------------------------------------
-- 2. REFERRAL ACCOUNTS (public.sf_referral_accounts)
--    Unique referral code per eligible user (Customer, Business Partner, Retailer).
--    Also serves as the row-level lock anchor for atomic checkout reservations.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_referral_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_code TEXT NOT NULL UNIQUE,
  referrer_type TEXT NOT NULL DEFAULT 'customer' CHECK (
    referrer_type IN ('customer', 'business_partner', 'retailer')
  ),
  is_suspended BOOLEAN NOT NULL DEFAULT false,
  suspension_reason TEXT NULL,
  suspended_by UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  suspended_at TIMESTAMPTZ NULL,
  risk_score INTEGER NOT NULL DEFAULT 0 CHECK (risk_score >= 0 AND risk_score <= 100),
  risk_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_referral_accounts_code_upper
  ON public.sf_referral_accounts (UPPER(referral_code));

CREATE INDEX IF NOT EXISTS idx_sf_referral_accounts_type_suspended
  ON public.sf_referral_accounts (referrer_type, is_suspended, created_at DESC);

ALTER TABLE public.sf_referral_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_referral_accounts_owner_select" ON public.sf_referral_accounts;
CREATE POLICY "sf_referral_accounts_owner_select"
  ON public.sf_referral_accounts
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_referral_accounts_admin_all" ON public.sf_referral_accounts;
CREATE POLICY "sf_referral_accounts_admin_all"
  ON public.sf_referral_accounts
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

REVOKE ALL ON TABLE public.sf_referral_accounts FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_referral_accounts FROM anon;
REVOKE ALL ON TABLE public.sf_referral_accounts FROM authenticated;
GRANT SELECT ON TABLE public.sf_referral_accounts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_referral_accounts TO service_role;

-- -----------------------------------------------------------------------------
-- 3. IMMUTABLE REFERRAL ATTRIBUTION TABLE (public.sf_referrals)
--    Guarantees:
--      * One new customer can have AT MOST ONE valid referrer (UNIQUE referred_user_id)
--      * Referrer can NEVER equal referred customer (CHECK constraint)
--      * Only ONE qualifying first order per referred customer
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_code TEXT NOT NULL,
  referrer_type TEXT NOT NULL CHECK (
    referrer_type IN ('customer', 'business_partner', 'retailer')
  ),
  status TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (
    status IN (
      'REGISTERED',
      'PENDING',
      'AVAILABLE',
      'REDEEMED',
      'REVERSED',
      'EXPIRED',
      'CANCELLED'
    )
  ),
  first_order_id TEXT NULL UNIQUE,
  first_order_amount_paise BIGINT NULL CHECK (first_order_amount_paise IS NULL OR first_order_amount_paise >= 0),
  first_order_eligible_paise BIGINT NULL CHECK (first_order_eligible_paise IS NULL OR first_order_eligible_paise >= 0),
  first_order_paid_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  eligibility_ends_at TIMESTAMPTZ NULL,
  reward_amount_paise BIGINT NOT NULL DEFAULT 0 CHECK (reward_amount_paise >= 0),
  welcome_reward_paise BIGINT NOT NULL DEFAULT 0 CHECK (welcome_reward_paise >= 0),
  reversal_reason TEXT NULL,
  risk_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  attribution_source TEXT NOT NULL DEFAULT 'register_link',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sf_referrals_no_self_referral CHECK (referrer_user_id <> referred_user_id)
);

CREATE INDEX IF NOT EXISTS idx_sf_referrals_referrer_created
  ON public.sf_referrals (referrer_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_referrals_status_eligibility
  ON public.sf_referrals (status, eligibility_ends_at);

CREATE INDEX IF NOT EXISTS idx_sf_referrals_type_status
  ON public.sf_referrals (referrer_type, status, created_at DESC);

ALTER TABLE public.sf_referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_referrals_participant_select" ON public.sf_referrals;
CREATE POLICY "sf_referrals_participant_select"
  ON public.sf_referrals
  FOR SELECT
  TO authenticated
  USING (auth.uid() = referrer_user_id OR auth.uid() = referred_user_id);

DROP POLICY IF EXISTS "sf_referrals_admin_all" ON public.sf_referrals;
CREATE POLICY "sf_referrals_admin_all"
  ON public.sf_referrals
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

-- [PHASE A SECURITY FIX] Strictly service_role-only (zero authenticated table grants;
-- all referral reads/writes go through server-side Next.js APIs; reconciles with Check S1).
REVOKE ALL ON TABLE public.sf_referrals FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_referrals FROM anon;
REVOKE ALL ON TABLE public.sf_referrals FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_referrals TO service_role;

-- -----------------------------------------------------------------------------
-- 4. IMMUTABLE REWARDS WALLET TRANSACTION LEDGER (public.sf_reward_ledger)
--    Single source of truth for wallet balances. Every credit, release,
--    redemption, reversal, expiry, and manual admin adjustment is recorded here.
--    No client UPDATE/DELETE is permitted.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_reward_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_code TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_id UUID NULL REFERENCES public.sf_referrals(id) ON DELETE SET NULL,
  referrer_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  referred_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  order_id TEXT NULL,
  razorpay_order_id TEXT NULL,
  entry_type TEXT NOT NULL CHECK (
    entry_type IN (
      'REFERRAL_BONUS',
      'WELCOME_REWARD',
      'CHECKOUT_REDEMPTION',
      'REDEMPTION_RESTORE',
      'PARTIAL_REFUND_ADJUSTMENT',
      'REVERSAL',
      'EXPIRY',
      'ADMIN_CREDIT',
      'ADMIN_DEBIT'
    )
  ),
  direction TEXT NOT NULL CHECK (direction IN ('CREDIT', 'DEBIT')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  amount_rupees NUMERIC(12,2) GENERATED ALWAYS AS (ROUND((amount_paise::numeric / 100.0), 2)) STORED,
  status TEXT NOT NULL CHECK (
    status IN (
      'PENDING',
      'AVAILABLE',
      'REDEEMED',
      'REVERSED',
      'EXPIRED',
      'CANCELLED'
    )
  ),
  available_at TIMESTAMPTZ NULL,
  redeemed_at TIMESTAMPTZ NULL,
  reversed_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NULL,
  reversal_reason TEXT NULL,
  notes TEXT NULL,
  actor_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_user_status_created
  ON public.sf_reward_ledger (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_order_id
  ON public.sf_reward_ledger (order_id)
  WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_referral_id
  ON public.sf_reward_ledger (referral_id)
  WHERE referral_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_status_available
  ON public.sf_reward_ledger (status, available_at)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_sf_reward_ledger_status_expires
  ON public.sf_reward_ledger (status, expires_at)
  WHERE status = 'AVAILABLE' AND expires_at IS NOT NULL;

ALTER TABLE public.sf_reward_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_reward_ledger_owner_select" ON public.sf_reward_ledger;
CREATE POLICY "sf_reward_ledger_owner_select"
  ON public.sf_reward_ledger
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_reward_ledger_admin_all" ON public.sf_reward_ledger;
CREATE POLICY "sf_reward_ledger_admin_all"
  ON public.sf_reward_ledger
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

REVOKE ALL ON TABLE public.sf_reward_ledger FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_reward_ledger FROM anon;
REVOKE ALL ON TABLE public.sf_reward_ledger FROM authenticated;
GRANT SELECT ON TABLE public.sf_reward_ledger TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_reward_ledger TO service_role;

-- -----------------------------------------------------------------------------
-- 5. CHECKOUT REWARD RESERVATIONS (public.sf_reward_reservations)
--    Safely locks store credit during Razorpay checkout so concurrent checkouts
--    cannot double-spend the same balance. Confirmed on verified payment or
--    released on cancel/failure/expiry.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_reward_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  razorpay_order_id TEXT NOT NULL UNIQUE,
  order_id TEXT NULL,
  reserved_paise BIGINT NOT NULL CHECK (reserved_paise > 0),
  status TEXT NOT NULL DEFAULT 'RESERVED' CHECK (
    status IN ('RESERVED', 'CONFIRMED', 'RELEASED', 'EXPIRED')
  ),
  expires_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ NULL,
  released_at TIMESTAMPTZ NULL,
  release_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_reward_reservations_user_active
  ON public.sf_reward_reservations (user_id, status, expires_at);

ALTER TABLE public.sf_reward_reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_reward_reservations_owner_select" ON public.sf_reward_reservations;
CREATE POLICY "sf_reward_reservations_owner_select"
  ON public.sf_reward_reservations
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sf_reward_reservations_admin_all" ON public.sf_reward_reservations;
CREATE POLICY "sf_reward_reservations_admin_all"
  ON public.sf_reward_reservations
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

REVOKE ALL ON TABLE public.sf_reward_reservations FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_reward_reservations FROM anon;
REVOKE ALL ON TABLE public.sf_reward_reservations FROM authenticated;
GRANT SELECT ON TABLE public.sf_reward_reservations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_reward_reservations TO service_role;

-- -----------------------------------------------------------------------------
-- 6. USER IN-APP NOTIFICATIONS (public.sf_user_notifications)
--    Idempotent per-user notifications for referral & rewards lifecycle events.
--    UNIQUE(idempotency_key) prevents duplicate notifications on webhook retries.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_user_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'referral_rewards',
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  action_url TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_user_notifications_user_read
  ON public.sf_user_notifications (user_id, is_read, created_at DESC);

ALTER TABLE public.sf_user_notifications ENABLE ROW LEVEL SECURITY;

-- [CONSOLIDATED] sf_user_notifications_owner_select defined canonically in Section 20.

-- [CONSOLIDATED] sf_user_notifications_owner_update defined canonically in Section 20.

DROP POLICY IF EXISTS "sf_user_notifications_admin_all" ON public.sf_user_notifications;
CREATE POLICY "sf_user_notifications_admin_all"
  ON public.sf_user_notifications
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

REVOKE ALL ON TABLE public.sf_user_notifications FROM PUBLIC;
REVOKE ALL ON TABLE public.sf_user_notifications FROM anon;
REVOKE ALL ON TABLE public.sf_user_notifications FROM authenticated;
GRANT SELECT, UPDATE (is_read, read_at) ON TABLE public.sf_user_notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_user_notifications TO service_role;

-- -----------------------------------------------------------------------------
-- 7. ATOMIC WALLET RESERVATION & CONFIRMATION RPC FUNCTIONS
--    Locks sf_referral_accounts row FOR UPDATE to eliminate concurrent double-spend.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sf_reserve_reward_balance(
  p_user_id UUID,
  p_razorpay_order_id TEXT,
  p_amount_paise BIGINT,
  p_ttl_minutes INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account_id UUID;
  v_is_suspended BOOLEAN;
  v_available_credits BIGINT := 0;
  v_total_debits BIGINT := 0;
  v_active_reserved BIGINT := 0;
  v_spendable BIGINT := 0;
  v_existing RECORD;
  v_reservation_id UUID;
BEGIN
  IF p_user_id IS NULL OR COALESCE(TRIM(p_razorpay_order_id), '') = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'User ID and Razorpay order ID are required.');
  END IF;

  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Reservation amount must be greater than zero.');
  END IF;

  -- Lock user's referral account row to serialize concurrent checkout redemptions
  SELECT id, is_suspended INTO v_account_id, v_is_suspended
  FROM public.sf_referral_accounts
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_account_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'No referral rewards wallet found for this account.');
  END IF;

  IF v_is_suspended THEN
    RETURN jsonb_build_object('success', false, 'error', 'Your rewards wallet is currently suspended for review.');
  END IF;

  -- Idempotency check for same razorpay_order_id
  SELECT id, reserved_paise, status INTO v_existing
  FROM public.sf_reward_reservations
  WHERE razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status IN ('RESERVED', 'CONFIRMED') AND v_existing.reserved_paise = p_amount_paise THEN
      RETURN jsonb_build_object(
        'success', true,
        'duplicate', true,
        'reservation_id', v_existing.id,
        'reserved_paise', v_existing.reserved_paise
      );
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'A conflicting reward reservation already exists for this checkout order.');
  END IF;

  -- Expire stale reservations atomically before computing spendable balance
  UPDATE public.sf_reward_reservations
  SET status = 'EXPIRED',
      released_at = NOW(),
      release_reason = 'Checkout reservation expired',
      updated_at = NOW()
  WHERE user_id = p_user_id
    AND status = 'RESERVED'
    AND expires_at <= NOW();

  -- Compute authoritative AVAILABLE balance strictly from immutable ledger
  SELECT COALESCE(SUM(amount_paise), 0) INTO v_available_credits
  FROM public.sf_reward_ledger
  WHERE user_id = p_user_id
    AND direction = 'CREDIT'
    AND status = 'AVAILABLE'
    AND (expires_at IS NULL OR expires_at > NOW());

  SELECT COALESCE(SUM(amount_paise), 0) INTO v_total_debits
  FROM public.sf_reward_ledger
  WHERE user_id = p_user_id
    AND direction = 'DEBIT'
    AND status IN ('REDEEMED', 'AVAILABLE');

  SELECT COALESCE(SUM(reserved_paise), 0) INTO v_active_reserved
  FROM public.sf_reward_reservations
  WHERE user_id = p_user_id
    AND status = 'RESERVED'
    AND expires_at > NOW();

  v_spendable := GREATEST(0, v_available_credits - v_total_debits - v_active_reserved);

  IF p_amount_paise > v_spendable THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient available rewards balance.',
      'spendable_paise', v_spendable
    );
  END IF;

  INSERT INTO public.sf_reward_reservations (
    user_id,
    razorpay_order_id,
    reserved_paise,
    status,
    expires_at
  )
  VALUES (
    p_user_id,
    p_razorpay_order_id,
    p_amount_paise,
    'RESERVED',
    NOW() + make_interval(mins => GREATEST(5, LEAST(120, COALESCE(p_ttl_minutes, 30))))
  )
  RETURNING id INTO v_reservation_id;

  RETURN jsonb_build_object(
    'success', true,
    'duplicate', false,
    'reservation_id', v_reservation_id,
    'reserved_paise', p_amount_paise,
    'remaining_spendable_paise', GREATEST(0, v_spendable - p_amount_paise)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sf_confirm_reward_reservation(
  p_razorpay_order_id TEXT,
  p_order_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res RECORD;
  v_ledger_id UUID;
  v_tx_code TEXT;
BEGIN
  SELECT * INTO v_res
  FROM public.sf_reward_reservations
  WHERE razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'reserved_paise', 0, 'no_reservation', true);
  END IF;

  IF v_res.status = 'CONFIRMED' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'reserved_paise', v_res.reserved_paise);
  END IF;

  IF v_res.status IN ('RELEASED', 'EXPIRED') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Reward reservation was already released or expired.');
  END IF;

  UPDATE public.sf_reward_reservations
  SET status = 'CONFIRMED',
      order_id = p_order_id,
      confirmed_at = NOW(),
      updated_at = NOW()
  WHERE id = v_res.id;

  v_tx_code := 'SF-RDM-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 10));

  INSERT INTO public.sf_reward_ledger (
    transaction_code,
    idempotency_key,
    user_id,
    order_id,
    razorpay_order_id,
    entry_type,
    direction,
    amount_paise,
    status,
    redeemed_at,
    notes,
    metadata
  )
  VALUES (
    v_tx_code,
    'redeem:' || p_razorpay_order_id,
    v_res.user_id,
    p_order_id,
    p_razorpay_order_id,
    'CHECKOUT_REDEMPTION',
    'DEBIT',
    v_res.reserved_paise,
    'REDEEMED',
    NOW(),
    'Store credit redeemed on SWAMY FOODS order #' || COALESCE(p_order_id, ''),
    jsonb_build_object('reservation_id', v_res.id)
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_ledger_id;

  RETURN jsonb_build_object(
    'success', true,
    'duplicate', (v_ledger_id IS NULL),
    'reserved_paise', v_res.reserved_paise,
    'user_id', v_res.user_id,
    'ledger_id', v_ledger_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sf_release_reward_reservation(
  p_razorpay_order_id TEXT,
  p_reason TEXT DEFAULT 'Checkout cancelled or failed'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_res RECORD;
BEGIN
  SELECT * INTO v_res
  FROM public.sf_reward_reservations
  WHERE razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'released', false);
  END IF;

  IF v_res.status <> 'RESERVED' THEN
    RETURN jsonb_build_object('success', true, 'released', false, 'status', v_res.status);
  END IF;

  UPDATE public.sf_reward_reservations
  SET status = 'RELEASED',
      released_at = NOW(),
      release_reason = COALESCE(NULLIF(TRIM(p_reason), ''), 'Checkout cancelled or failed'),
      updated_at = NOW()
  WHERE id = v_res.id;

  RETURN jsonb_build_object(
    'success', true,
    'released', true,
    'reserved_paise', v_res.reserved_paise,
    'user_id', v_res.user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sf_reserve_reward_balance(UUID, TEXT, BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sf_confirm_reward_reservation(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sf_release_reward_reservation(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.sf_reserve_reward_balance(UUID, TEXT, BIGINT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.sf_confirm_reward_reservation(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.sf_release_reward_reservation(TEXT, TEXT) TO service_role;

-- -----------------------------------------------------------------------------
-- 8. OPTIONAL ADDITIVE COLUMNS ON `public.orders` FOR EXPLICIT REWARD ACCOUNTING
--    Keeps platform-funded referral credit separate from coupon & seller discounts.
-- -----------------------------------------------------------------------------
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS reward_discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ NULL;

-- [CANDIDATE] Single post-COMMIT NOTIFY pgrst, 'reload schema' executes after final COMMIT below.


-- =============================================================================
-- VERIFICATION SQL (Run AFTER applying migration in Supabase SQL Editor)
-- =============================================================================
-- SELECT table_name FROM information_schema.tables
--  WHERE table_schema = 'public'
--    AND table_name IN (
--      'sf_referral_settings',
--      'sf_referral_accounts',
--      'sf_referrals',
--      'sf_reward_ledger',
--      'sf_reward_reservations',
--      'sf_user_notifications'
--    )
--  ORDER BY table_name;
--
-- SELECT * FROM public.sf_referral_settings WHERE id = 'default';
--
-- SELECT proname FROM pg_proc
--  WHERE proname IN (
--    'sf_reserve_reward_balance',
--    'sf_confirm_reward_reservation',
--    'sf_release_reward_reservation'
--  );

-- ----------------------------------------------------------------------------
-- SECTION 16 — Customer Personal Hub: Wishlist, Preferences, Gift Profiles & Support Tickets (20261202, hardened)
-- ----------------------------------------------------------------------------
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
-- [CONSOLIDATED] sf_user_notifications already created in Section 15; reconciled in Section 19.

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
-- [CONSOLIDATED HARDENING] Replaced overly permissive FOR ALL policy with SELECT + UPDATE-own policies in Section 19.

-- Explicit Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_customer_wishlist TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_customer_preferences TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sf_customer_gift_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.sf_support_tickets TO authenticated;
GRANT SELECT, INSERT ON public.sf_support_ticket_messages TO authenticated;
REVOKE ALL ON TABLE public.sf_user_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (is_read, read_at) ON TABLE public.sf_user_notifications TO authenticated;

-- ----------------------------------------------------------------------------
-- SECTION 17 — Marketplace Escalation, Packaging & Audit Extensions (20261203)
-- ----------------------------------------------------------------------------
-- ============================================================================
-- SWAMY FOODS — Additive Marketplace Hardening Migration (2026-12-03)
-- ============================================================================
-- Strictly additive & idempotent migration for:
--   1. Seller Suborder 15-Minute Timeout Escalation, Customer Delay Idempotency
--      & Admin Attention Resolution tracking (`public.sf_seller_suborders`).
--   2. Optional Packaging Cost per unit on Seller Price Submissions
--      (`public.sf_seller_price_submissions`).
--   3. Targeted partial indexes for fast timeout escalation sweeps & Admin
--      Seller Activity Monitoring (`public.sf_partner_activity_logs`).
--
-- SAFETY GUARANTEES:
--   - Does NOT drop, rename, or alter existing columns or data.
--   - Does NOT weaken Row Level Security (RLS).
--   - Safe to re-run multiple times (IF NOT EXISTS guards everywhere).
--   - DO NOT run automatically without explicit Admin approval on production.
-- ============================================================================


-- 1. Escalated Orders (`ADMIN ATTENTION REQUIRED`) & Customer Delay Idempotency
ALTER TABLE IF EXISTS public.sf_seller_suborders
  ADD COLUMN IF NOT EXISTS admin_attention_required BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS customer_delay_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_resolution_status TEXT,
  ADD COLUMN IF NOT EXISTS admin_resolution_notes TEXT,
  ADD COLUMN IF NOT EXISTS admin_resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_resolved_by UUID;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'sf_seller_suborders'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'sf_seller_suborders_admin_resolution_status_check'
  ) THEN
    ALTER TABLE public.sf_seller_suborders
      ADD CONSTRAINT sf_seller_suborders_admin_resolution_status_check
      CHECK (
        admin_resolution_status IS NULL
        OR admin_resolution_status IN (
          'contacted_seller',
          'reassigned',
          'manual_refund_review',
          'resolved'
        )
      );
  END IF;
END $$;

-- Partial index for fast 15-minute acceptance timeout sweeps (pending non-first-party suborders)
CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_pending_timeout_sweep
  ON public.sf_seller_suborders (acceptance_deadline_at, created_at)
  WHERE is_first_party = FALSE AND acceptance_status = 'pending_acceptance';

-- Partial index for fast Admin Escalated Orders / Admin Attention queue queries
CREATE INDEX IF NOT EXISTS idx_sf_seller_suborders_admin_attention
  ON public.sf_seller_suborders (escalated_to_admin_at DESC NULLS LAST, created_at DESC)
  WHERE admin_attention_required = TRUE OR acceptance_status IN ('escalated', 'rejected');

-- 2. Optional Packaging Cost on Seller Price Submissions
ALTER TABLE IF EXISTS public.sf_seller_price_submissions
  ADD COLUMN IF NOT EXISTS packaging_cost NUMERIC(12, 2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'sf_seller_price_submissions'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'sf_seller_price_submissions_packaging_cost_nonnegative'
  ) THEN
    ALTER TABLE public.sf_seller_price_submissions
      ADD CONSTRAINT sf_seller_price_submissions_packaging_cost_nonnegative
      CHECK (packaging_cost >= 0);
  END IF;
END $$;

-- 3. Helpful composite index for Seller Activity Monitoring (Admin timeline queries)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name = 'sf_partner_activity_logs'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_partner_created
      ON public.sf_partner_activity_logs (partner_user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sf_partner_activity_logs_event_created
      ON public.sf_partner_activity_logs (event_type, created_at DESC);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- SECTION 18 — Admin-Created Sellers, Private Bank Accounts, Bulk Import & Product History (20261204)
-- ----------------------------------------------------------------------------
-- ============================================================================
-- SWAMY FOODS — PHASE 1 FINAL SELF-CONTAINED SQL MIGRATION
-- Admin-Created Seller Accounts, Seller Product Ownership History &
-- Bulk CSV/Excel Product Import with Safe Rollback
-- ============================================================================
-- Migration: 20261204_phase1_admin_sellers_products_bulk_import.sql
--
-- SAFETY GUARANTEES:
-- - SELF-CONTAINED: Creates `public.sf_partners` cleanly if not yet present.
-- - STRICTLY ADDITIVE & IDEMPOTENT (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`).
-- - ZERO destructive DDL (no DROP TABLE, no DROP COLUMN, no TRUNCATE).
-- - ZERO changes to existing RLS policies on `public.products`,
--   `public.sf_profiles`, `public.sf_product_managers`, or
--   `public.sf_category_seller_access`.
-- - Enforces strict Row Level Security (RLS) on all 4 Phase 1 tables and grants
--   explicit CRUD privileges to `service_role` while revoking `PUBLIC`/`anon`.
-- - LOCAL MIGRATION FILE ONLY — apply in Supabase SQL Editor after review.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. SELLER MASTER TABLE (`public.sf_partners`) — Self-Contained Creation
--    Links cleanly to existing `public.sf_profiles(user_id)`.
--    Does NOT duplicate `sf_profiles`, `sf_product_managers`, or
--    `sf_category_seller_access`.
-- ----------------------------------------------------------------------------
-- [CONSOLIDATED] public.sf_partners already created above; additive ALTER TABLE statements below remain active.

-- Additive safety guard if an earlier subset of `public.sf_partners` existed
ALTER TABLE public.sf_partners
  ADD COLUMN IF NOT EXISTS seller_code TEXT,
  ADD COLUMN IF NOT EXISTS business_category TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS shop_licence_number TEXT,
  ADD COLUMN IF NOT EXISTS gst_number TEXT,
  ADD COLUMN IF NOT EXISTS fssai_number TEXT,
  ADD COLUMN IF NOT EXISTS pricing_model TEXT NULL,
  ADD COLUMN IF NOT EXISTS commission_override_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS max_commission_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS commission_agreement_notes TEXT,
  ADD COLUMN IF NOT EXISTS payout_agreement_notes TEXT,
  ADD COLUMN IF NOT EXISTS allow_document_submission BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS approval_method TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS kyc_consent_accepted BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kyc_consent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS correction_notes TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS onboarding_source TEXT NOT NULL DEFAULT 'self_registered',
  ADD COLUMN IF NOT EXISTS created_by_admin_id UUID,
  ADD COLUMN IF NOT EXISTS invite_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS invite_count INTEGER NOT NULL DEFAULT 0;

-- Backfill unique seller_code ONLY for rows where seller_code is currently empty
UPDATE public.sf_partners
SET seller_code = 'SF-SLR-' || UPPER(SUBSTRING(REPLACE(id::text, '-', ''), 1, 8))
WHERE seller_code IS NULL OR BTRIM(seller_code) = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_partners_seller_code_unique
  ON public.sf_partners (seller_code)
  WHERE seller_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sf_partners_status
  ON public.sf_partners (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_partners_email
  ON public.sf_partners (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_sf_partners_mobile
  ON public.sf_partners (mobile);

ALTER TABLE public.sf_partners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_partners_admin_all" ON public.sf_partners;
CREATE POLICY "sf_partners_admin_all"
  ON public.sf_partners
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

DROP POLICY IF EXISTS "sf_partners_self_read" ON public.sf_partners;
CREATE POLICY "sf_partners_self_read"
  ON public.sf_partners
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    AND status <> 'suspended'
    AND EXISTS (
      SELECT 1 FROM public.sf_profiles p
      WHERE p.user_id = auth.uid()
        AND p.is_active = true
    )
  );

-- [CANDIDATE FIX] Revoke ALL from PUBLIC, anon, authenticated before least-privilege SELECT
REVOKE ALL ON TABLE public.sf_partners FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sf_partners TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partners TO service_role;

-- ----------------------------------------------------------------------------
-- 2. RESTRICTED SELLER BANK DETAILS (`public.sf_partner_bank_accounts`)
--    Separated from general partner table for least-privilege financial access.
--    Full account numbers are NEVER exposed in logs or public APIs;
--    masked_account_number + account_last4 are stored for safe verification.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_partner_bank_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES public.sf_partners(id) ON DELETE CASCADE,
  partner_user_id UUID NOT NULL,
  account_holder_name TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  ifsc_code TEXT NOT NULL,
  masked_account_number TEXT NOT NULL,
  account_last4 TEXT NOT NULL CHECK (char_length(account_last4) = 4),
  account_type TEXT NOT NULL DEFAULT 'current' CHECK (account_type IN ('savings', 'current')),
  upi_id TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    verification_status IN ('pending', 'verified', 'rejected')
  ),
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT sf_partner_bank_accounts_partner_unique UNIQUE (partner_id)
);

CREATE INDEX IF NOT EXISTS idx_sf_partner_bank_accounts_user
  ON public.sf_partner_bank_accounts (partner_user_id);

ALTER TABLE public.sf_partner_bank_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_partner_bank_accounts_admin_all" ON public.sf_partner_bank_accounts;
CREATE POLICY "sf_partner_bank_accounts_admin_all"
  ON public.sf_partner_bank_accounts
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

DROP POLICY IF EXISTS "sf_partner_bank_accounts_owner_select" ON public.sf_partner_bank_accounts;
CREATE POLICY "sf_partner_bank_accounts_owner_select"
  ON public.sf_partner_bank_accounts
  FOR SELECT
  TO authenticated
  USING (partner_user_id = auth.uid());

REVOKE ALL ON TABLE public.sf_partner_bank_accounts FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.sf_partner_bank_accounts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_bank_accounts TO service_role;

-- ----------------------------------------------------------------------------
-- 3. BULK CSV/EXCEL PRODUCT IMPORT BATCHES (`public.sf_product_import_batches`)
--    Tracks every bulk import with validation counts, created product IDs,
--    and safe rollback status. Strictly Admin-only.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_product_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_user_id UUID NULL,
  seller_code TEXT NULL,
  seller_business_name TEXT NOT NULL DEFAULT 'SWAMY FOODS (Official)',
  file_name TEXT NOT NULL,
  file_format TEXT NOT NULL DEFAULT 'csv' CHECK (file_format IN ('csv', 'tsv', 'xlsx')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  imported_rows INTEGER NOT NULL DEFAULT 0,
  duplicate_rows INTEGER NOT NULL DEFAULT 0,
  error_rows INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (
    status IN ('completed', 'partial', 'rolled_back', 'failed')
  ),
  created_product_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  error_summary JSONB NOT NULL DEFAULT '[]'::jsonb,
  imported_by UUID NOT NULL,
  imported_by_email TEXT,
  rolled_back_by UUID NULL,
  rolled_back_at TIMESTAMPTZ NULL,
  rollback_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_product_import_batches_created
  ON public.sf_product_import_batches (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_product_import_batches_seller
  ON public.sf_product_import_batches (seller_user_id, created_at DESC);

ALTER TABLE public.sf_product_import_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_product_import_batches_admin_all" ON public.sf_product_import_batches;
CREATE POLICY "sf_product_import_batches_admin_all"
  ON public.sf_product_import_batches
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

REVOKE ALL ON TABLE public.sf_product_import_batches FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_product_import_batches TO service_role;

-- ----------------------------------------------------------------------------
-- 4. IMMUTABLE PRODUCT HISTORY LEDGER (`public.sf_product_history`)
--    Append-only audit trail of every product creation, edit, stock update,
--    archive/restore, ownership assignment, and bulk import/rollback.
--    Seller A can ONLY view history of products belonging to Seller A.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sf_product_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id TEXT NOT NULL,
  product_name TEXT,
  seller_user_id UUID NULL,
  actor_user_id UUID NULL,
  actor_role TEXT NOT NULL DEFAULT 'admin',
  actor_email TEXT NULL,
  action TEXT NOT NULL CHECK (
    action IN (
      'created',
      'updated',
      'stock_updated',
      'published',
      'hidden',
      'archived',
      'restored',
      'ownership_assigned',
      'bulk_imported',
      'bulk_rolled_back'
    )
  ),
  before_snapshot JSONB NULL,
  after_snapshot JSONB NULL,
  import_batch_id UUID NULL REFERENCES public.sf_product_import_batches(id) ON DELETE SET NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sf_product_history_product
  ON public.sf_product_history (product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_product_history_seller
  ON public.sf_product_history (seller_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sf_product_history_batch
  ON public.sf_product_history (import_batch_id)
  WHERE import_batch_id IS NOT NULL;

ALTER TABLE public.sf_product_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sf_product_history_admin_all" ON public.sf_product_history;
CREATE POLICY "sf_product_history_admin_all"
  ON public.sf_product_history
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

DROP POLICY IF EXISTS "sf_product_history_seller_select_own" ON public.sf_product_history;
CREATE POLICY "sf_product_history_seller_select_own"
  ON public.sf_product_history
  FOR SELECT
  TO authenticated
  USING (seller_user_id IS NOT NULL AND seller_user_id = auth.uid());

REVOKE ALL ON TABLE public.sf_product_history FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.sf_product_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_product_history TO service_role;

-- ----------------------------------------------------------------------------
-- 5. EXISTING `public.products` — ADDITIVE OWNERSHIP COLUMNS & INDEXES ONLY
--    Preserves ALL existing `products` RLS policies completely untouched.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'products'
  ) THEN
    ALTER TABLE public.products
      ADD COLUMN IF NOT EXISTS owner_id UUID,
      ADD COLUMN IF NOT EXISTS seller_id UUID,
      ADD COLUMN IF NOT EXISTS sku TEXT,
      ADD COLUMN IF NOT EXISTS seller_business_name TEXT,
      ADD COLUMN IF NOT EXISTS created_by_admin_id UUID,
      ADD COLUMN IF NOT EXISTS import_batch_id UUID;

    -- Keep seller_id synchronized with owner_id ONLY where one side is NULL
    UPDATE public.products
    SET seller_id = owner_id
    WHERE owner_id IS NOT NULL AND seller_id IS NULL;

    UPDATE public.products
    SET owner_id = seller_id
    WHERE seller_id IS NOT NULL AND owner_id IS NULL;
  END IF;
END $$;

-- [CANDIDATE FIX] Guard partial product indexes against legacy schemas without deleted_at
DO $$
DECLARE
  v_has_deleted_at boolean := false;
BEGIN
  IF to_regclass('public.products') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'deleted_at'
    ) INTO v_has_deleted_at;

    IF v_has_deleted_at THEN
      CREATE INDEX IF NOT EXISTS idx_products_owner_active
        ON public.products (owner_id, is_active)
        WHERE deleted_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_products_seller_sku
        ON public.products (owner_id, LOWER(sku))
        WHERE sku IS NOT NULL AND deleted_at IS NULL;
    ELSE
      CREATE INDEX IF NOT EXISTS idx_products_owner_active
        ON public.products (owner_id, is_active);

      CREATE INDEX IF NOT EXISTS idx_products_seller_sku
        ON public.products (owner_id, LOWER(sku))
        WHERE sku IS NOT NULL;
    END IF;
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- SECTION 19 — Halwa Charithra Digital Book Dedicated Table (20261205)
-- ----------------------------------------------------------------------------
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


-- ============================================================================
-- ROLLBACK (Run ONLY with explicit backup & owner confirmation)
-- DROP TABLE IF EXISTS public.sf_halwa_book_store;
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECTION 20 — Transactional Schema Reconciliation, Strict Immutability Guards,
--              Column-Level Notification Security & Scoped Least-Privilege Grants (20261206-R2)
-- ----------------------------------------------------------------------------
-- SAFETY GUARANTEES:
--   1. Atomic transaction (BEGIN ... COMMIT) — zero partial state on error.
--   2. Every ALTER TABLE, CREATE INDEX, CREATE POLICY, CREATE TRIGGER, GRANT,
--      REVOKE, and ALTER FUNCTION is guarded by to_regclass() / to_regprocedure()
--      and pg_policies existence checks.
--   3. ZERO table-wide UPDATE grants for authenticated on notifications — strictly
--      column-level UPDATE (is_read, read_at) + BEFORE UPDATE field-immutability trigger.
--   4. TRUE append-only immutability on sf_reward_ledger (blocks BOTH UPDATE and DELETE),
--      sf_product_history, and sf_partner_activity_logs.
--   5. ZERO global GRANT ALL ON ALL TABLES / SEQUENCES / FUNCTIONS statements —
--      minimum explicit permissions ONLY on migration-managed objects.
--   6. ZERO unapproved UPDATE statements on public.sf_shipping_settings.
-- ----------------------------------------------------------------------------
-- [CANDIDATE] Covered by the single top-level atomic BEGIN ... COMMIT transaction.

-- 20.1 Guarded reconciliation of public.sf_offers additive columns
DO $$
BEGIN
  IF to_regclass('public.sf_offers') IS NOT NULL THEN
    ALTER TABLE public.sf_offers
      ADD COLUMN IF NOT EXISTS badge_text TEXT NULL,
      ADD COLUMN IF NOT EXISTS offer_type TEXT NULL DEFAULT 'banner',
      ADD COLUMN IF NOT EXISTS coupon_code TEXT NULL,
      ADD COLUMN IF NOT EXISTS cta_url TEXT NULL,
      ADD COLUMN IF NOT EXISTS placement TEXT NULL DEFAULT 'homepage_banner',
      ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ NULL;
  ELSE
    RAISE NOTICE '[SECTION 20.1] Skipping public.sf_offers reconciliation: table not installed yet.';
  END IF;
END
$$;

-- 20.2 Guarded reconciliation & least-privilege hardening of public.sf_user_notifications
--      and public.sf_partner_notifications
--      * Column-level UPDATE (is_read, read_at) ONLY for authenticated (NO table-wide UPDATE).
--      * BEFORE UPDATE trigger blocks mutation of user_id/partner_user_id, event_type,
--        action_url, idempotency_key, category, title, message, metadata, created_at.
--      * Existing valid policies are preserved untouched; ONLY legacy unsafe
--        "sf_user_notifications_owner_all" (FOR ALL) is removed if present.
CREATE OR REPLACE FUNCTION public.sf_guard_user_notification_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.event_type IS DISTINCT FROM OLD.event_type
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.message IS DISTINCT FROM OLD.message
     OR NEW.action_url IS DISTINCT FROM OLD.action_url
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Only is_read and read_at may be updated on public.sf_user_notifications; protected fields are immutable.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sf_guard_partner_notification_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.partner_user_id IS DISTINCT FROM OLD.partner_user_id
     OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.message IS DISTINCT FROM OLD.message
     OR NEW.action_url IS DISTINCT FROM OLD.action_url
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Only is_read and read_at may be updated on public.sf_partner_notifications; protected fields are immutable.';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.sf_user_notifications') IS NOT NULL THEN
    ALTER TABLE public.sf_user_notifications
      ADD COLUMN IF NOT EXISTS idempotency_key TEXT NULL,
      ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Order Updates',
      ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT 'general',
      ADD COLUMN IF NOT EXISTS action_url TEXT NULL,
      ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ NULL;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sf_user_notifications' AND column_name = 'idempotency_key'
    ) THEN
      ALTER TABLE public.sf_user_notifications ALTER COLUMN idempotency_key DROP NOT NULL;
    END IF;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sf_user_notifications' AND column_name = 'event_type'
    ) THEN
      ALTER TABLE public.sf_user_notifications ALTER COLUMN event_type SET DEFAULT 'general';
    END IF;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_sf_user_notifications_idempotency_key
      ON public.sf_user_notifications (idempotency_key)
      WHERE idempotency_key IS NOT NULL;

    ALTER TABLE public.sf_user_notifications ENABLE ROW LEVEL SECURITY;

    -- Remove ONLY the legacy overly-permissive FOR ALL owner policy if it exists
    -- (FOR ALL allowed authenticated users to INSERT forged notifications and DELETE audit records).
    IF EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'sf_user_notifications'
        AND policyname = 'sf_user_notifications_owner_all'
    ) THEN
      DROP POLICY "sf_user_notifications_owner_all" ON public.sf_user_notifications;
    END IF;

    -- Create owner SELECT policy ONLY if missing (never unnecessarily drop existing valid policies)
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'sf_user_notifications'
        AND policyname = 'sf_user_notifications_owner_select'
    ) THEN
      CREATE POLICY "sf_user_notifications_owner_select"
        ON public.sf_user_notifications
        FOR SELECT
        TO authenticated
        USING (auth.uid() = user_id);
    END IF;

    -- Create owner UPDATE policy ONLY if missing
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'sf_user_notifications'
        AND policyname = 'sf_user_notifications_owner_update'
    ) THEN
      CREATE POLICY "sf_user_notifications_owner_update"
        ON public.sf_user_notifications
        FOR UPDATE
        TO authenticated
        USING (auth.uid() = user_id)
        WITH CHECK (auth.uid() = user_id);
    END IF;

    -- Create admin policy ONLY if missing
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'sf_user_notifications'
        AND policyname = 'sf_user_notifications_admin_all'
    ) THEN
      CREATE POLICY "sf_user_notifications_admin_all"
        ON public.sf_user_notifications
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
    END IF;

    -- Strict column-level UPDATE grant ONLY on (is_read, read_at); zero table-wide UPDATE
    REVOKE ALL ON TABLE public.sf_user_notifications FROM PUBLIC, anon, authenticated;
    GRANT SELECT, UPDATE (is_read, read_at) ON TABLE public.sf_user_notifications TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_user_notifications TO service_role;

    -- Attach field-immutability BEFORE UPDATE trigger
    DROP TRIGGER IF EXISTS trg_sf_user_notifications_protect_immutable_fields ON public.sf_user_notifications;
    CREATE TRIGGER trg_sf_user_notifications_protect_immutable_fields
      BEFORE UPDATE ON public.sf_user_notifications
      FOR EACH ROW EXECUTE FUNCTION public.sf_guard_user_notification_update();
  ELSE
    RAISE NOTICE '[SECTION 20.2] Skipping public.sf_user_notifications hardening: table not installed yet.';
  END IF;

  IF to_regclass('public.sf_partner_notifications') IS NOT NULL THEN
    -- Strict column-level UPDATE grant ONLY on (is_read, read_at) for partners too
    REVOKE ALL ON TABLE public.sf_partner_notifications FROM PUBLIC, anon, authenticated;
    GRANT SELECT, UPDATE (is_read, read_at) ON TABLE public.sf_partner_notifications TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sf_partner_notifications TO service_role;

    DROP TRIGGER IF EXISTS trg_sf_partner_notifications_protect_immutable_fields ON public.sf_partner_notifications;
    CREATE TRIGGER trg_sf_partner_notifications_protect_immutable_fields
      BEFORE UPDATE ON public.sf_partner_notifications
      FOR EACH ROW EXECUTE FUNCTION public.sf_guard_partner_notification_update();
  ELSE
    RAISE NOTICE '[SECTION 20.2] Skipping public.sf_partner_notifications hardening: table not installed yet.';
  END IF;
END
$$;

-- 20.3 public.sf_shipping_settings — NO AUTOMATIC PRODUCTION UPDATE
--      Zero rows in public.sf_shipping_settings are updated by Section 20.
--      Inspect existing id='default' values using the read-only Pre-Migration
--      Verification query before applying any owner-approved settings update.

-- 20.4 Strict Immutable Audit & Financial Ledger Guards (BOTH UPDATE & DELETE BLOCKED)
--      * SECURITY INVOKER + pinned SET search_path = public, pg_temp (no privilege escalation).
--      * sf_reward_ledger is 100% append-only: existing rows can NEVER be updated or deleted;
--        all lifecycle releases, expiries, reversals, and Admin manual adjustments MUST be
--        recorded as new append-only ledger rows.
CREATE OR REPLACE FUNCTION public.sf_block_audit_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is an immutable audit ledger; % operations are forbidden.', TG_TABLE_NAME, TG_OP;
END;
$$;

CREATE OR REPLACE FUNCTION public.sf_block_reward_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'public.sf_reward_ledger is an immutable append-only financial ledger; % operations are forbidden. Insert a new reversal or adjustment entry instead.', TG_OP;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.sf_product_history') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_sf_product_history_immutable ON public.sf_product_history;
    CREATE TRIGGER trg_sf_product_history_immutable
      BEFORE UPDATE OR DELETE ON public.sf_product_history
      FOR EACH ROW EXECUTE FUNCTION public.sf_block_audit_ledger_mutation();

    DROP TRIGGER IF EXISTS trg_sf_product_history_no_truncate ON public.sf_product_history;
    CREATE TRIGGER trg_sf_product_history_no_truncate
      BEFORE TRUNCATE ON public.sf_product_history
      FOR EACH STATEMENT EXECUTE FUNCTION public.sf_block_audit_ledger_mutation();

    REVOKE ALL ON TABLE public.sf_product_history FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT ON TABLE public.sf_product_history TO authenticated;
    GRANT SELECT, INSERT ON TABLE public.sf_product_history TO service_role;
  ELSE
    RAISE NOTICE '[SECTION 20.4] Skipping public.sf_product_history trigger: table not installed yet.';
  END IF;

  IF to_regclass('public.sf_partner_activity_logs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_sf_partner_activity_logs_immutable ON public.sf_partner_activity_logs;
    CREATE TRIGGER trg_sf_partner_activity_logs_immutable
      BEFORE UPDATE OR DELETE ON public.sf_partner_activity_logs
      FOR EACH ROW EXECUTE FUNCTION public.sf_block_audit_ledger_mutation();

    DROP TRIGGER IF EXISTS trg_sf_partner_activity_logs_no_truncate ON public.sf_partner_activity_logs;
    CREATE TRIGGER trg_sf_partner_activity_logs_no_truncate
      BEFORE TRUNCATE ON public.sf_partner_activity_logs
      FOR EACH STATEMENT EXECUTE FUNCTION public.sf_block_audit_ledger_mutation();

    REVOKE ALL ON TABLE public.sf_partner_activity_logs FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT ON TABLE public.sf_partner_activity_logs TO authenticated;
    GRANT SELECT, INSERT ON TABLE public.sf_partner_activity_logs TO service_role;
  ELSE
    RAISE NOTICE '[SECTION 20.4] Skipping public.sf_partner_activity_logs trigger: table not installed yet.';
  END IF;

  IF to_regclass('public.sf_reward_ledger') IS NOT NULL THEN
    -- Replace any legacy DELETE-only trigger with full UPDATE+DELETE+TRUNCATE immutability triggers
    DROP TRIGGER IF EXISTS trg_sf_reward_ledger_no_delete ON public.sf_reward_ledger;
    DROP TRIGGER IF EXISTS trg_sf_reward_ledger_immutable ON public.sf_reward_ledger;
    CREATE TRIGGER trg_sf_reward_ledger_immutable
      BEFORE UPDATE OR DELETE ON public.sf_reward_ledger
      FOR EACH ROW EXECUTE FUNCTION public.sf_block_reward_ledger_mutation();

    DROP TRIGGER IF EXISTS trg_sf_reward_ledger_no_truncate ON public.sf_reward_ledger;
    CREATE TRIGGER trg_sf_reward_ledger_no_truncate
      BEFORE TRUNCATE ON public.sf_reward_ledger
      FOR EACH STATEMENT EXECUTE FUNCTION public.sf_block_reward_ledger_mutation();

    REVOKE ALL ON TABLE public.sf_reward_ledger FROM PUBLIC, anon, authenticated, service_role;
    GRANT SELECT ON TABLE public.sf_reward_ledger TO authenticated;
    GRANT SELECT, INSERT ON TABLE public.sf_reward_ledger TO service_role;
  ELSE
    RAISE NOTICE '[SECTION 20.4] Skipping public.sf_reward_ledger trigger: table not installed yet.';
  END IF;
END
$$;

-- 20.5 Scoped Function Hardening (ONLY migration-managed functions — NO global GRANT ON ALL FUNCTIONS)
DO $$
DECLARE
  v_fn_sig text;
BEGIN
  FOREACH v_fn_sig IN ARRAY ARRAY[
    'public.sf_record_paid_order_with_shipping(text, text, text, text, text, text, jsonb, numeric, text, text, text, uuid, numeric, numeric, text, numeric, integer, integer, integer, text, text, text, jsonb)',
    'public.sf_cancel_order_and_restore_stock(text, uuid, text)',
    'public.sf_reserve_reward_balance(uuid, text, bigint, integer)',
    'public.sf_confirm_reward_reservation(text, text)',
    'public.sf_release_reward_reservation(text, text)',
    'public.sf_block_audit_ledger_mutation()',
    'public.sf_block_reward_ledger_mutation()',
    'public.sf_guard_user_notification_update()',
    'public.sf_guard_partner_notification_update()'
  ]
  LOOP
    IF to_regprocedure(v_fn_sig) IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', v_fn_sig);
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn_sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn_sig);
    ELSE
      RAISE NOTICE '[SECTION 20.5] Function % not found — skipping.', v_fn_sig;
    END IF;
  END LOOP;
END
$$;

-- 20.6 Scoped Least-Privilege Table & Sequence Grants ONLY for migration-managed objects
--      (Replaces global GRANT ALL ON ALL TABLES / SEQUENCES / FUNCTIONS completely
--       and strips Supabase default TRUNCATE / REFERENCES / TRIGGER privileges.)
DO $$
DECLARE
  v_priv_table text;
  v_mig_table  text;
  v_seq_rec    record;
BEGIN
  -- A. Admin-only & Partner read-only tables: revoke ALL from PUBLIC, anon, authenticated,
  --    then grant strictly SELECT to authenticated (bounded by RLS — zero TRUNCATE or write grants).
  FOREACH v_priv_table IN ARRAY ARRAY[
    'sf_shipping_zones',
    'sf_shipping_rate_slabs',
    'sf_feature_controls',
    'sf_commission_settings',
    'sf_halwa_book_store',
    'sf_admin_notifications',
    'sf_partner_bank_accounts',
    'sf_product_import_batches',
    'sf_partners',
    'sf_partner_settlements',
    'sf_seller_price_submissions',
    'sf_partner_order_alerts',
    'sf_partner_documents'
  ]
  LOOP
    IF to_regclass(format('public.%I', v_priv_table)) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_priv_table);
      EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_priv_table);
    END IF;
  END LOOP;

  -- A2. Customer self-service tables (owner-isolated by RLS): revoke ALL (stripping default
  --     TRUNCATE / REFERENCES / TRIGGER), then grant scoped DML only to authenticated.
  FOREACH v_priv_table IN ARRAY ARRAY[
    'sf_customer_addresses',
    'sf_customer_wishlist',
    'sf_customer_preferences',
    'sf_customer_gift_profiles'
  ]
  LOOP
    IF to_regclass(format('public.%I', v_priv_table)) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_priv_table);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', v_priv_table);
    END IF;
  END LOOP;

  -- A3. Support tables (owner-isolated by RLS): no DELETE or TRUNCATE for authenticated.
  IF to_regclass('public.sf_support_tickets') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.sf_support_tickets FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE ON TABLE public.sf_support_tickets TO authenticated;
  END IF;

  IF to_regclass('public.sf_support_ticket_messages') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.sf_support_ticket_messages FROM PUBLIC, anon, authenticated;
    GRANT SELECT, INSERT ON TABLE public.sf_support_ticket_messages TO authenticated;
  END IF;

  -- B. Explicit minimum DML grants (SELECT, INSERT, UPDATE, DELETE — NOT TRUNCATE/TRIGGER/REFERENCES/ALL)
  --    ONLY on the 47 mutable tables installed by this migration (the 3 immutable ledger
  --    tables receive strictly SELECT, INSERT in Section 20.4 above).
  FOREACH v_mig_table IN ARRAY ARRAY[
    'sf_shipping_settings',
    'sf_shipping_zones',
    'sf_shipping_rate_slabs',
    'sf_customer_addresses',
    'sf_razorpay_webhook_events',
    'sf_payment_intents',
    'sf_coupon_redemptions',
    'sf_coupon_events',
    'sf_offers',
    'sf_refunds',
    'sf_shipments',
    'sf_order_events',
    'sf_notification_events',
    'sf_store_settings',
    'sf_homepage_sections',
    'sf_video_reviews',
    'sf_review_helpful_votes',
    'sf_newsletter_subscribers',
    'sf_feature_controls',
    'sf_partners',
    'sf_commission_settings',
    'sf_partner_settlements',
    'sf_seller_suborders',
    'sf_inventory_history',
    'sf_settlement_suborder_links',
    'sf_commission_history',
    'sf_marketplace_policy_controls',
    'sf_seller_price_submissions',
    'sf_price_revision_history',
    'sf_partner_order_alerts',
    'sf_push_subscriptions',
    'sf_partner_documents',
    'sf_admin_notifications',
    'sf_partner_notifications',
    'sf_referral_settings',
    'sf_referral_accounts',
    'sf_referrals',
    'sf_reward_reservations',
    'sf_user_notifications',
    'sf_customer_wishlist',
    'sf_customer_preferences',
    'sf_customer_gift_profiles',
    'sf_support_tickets',
    'sf_support_ticket_messages',
    'sf_partner_bank_accounts',
    'sf_product_import_batches',
    'sf_halwa_book_store'
  ]
  LOOP
    IF to_regclass(format('public.%I', v_mig_table)) IS NOT NULL THEN
      EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM service_role', v_mig_table);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', v_mig_table);
    END IF;
  END LOOP;

  -- C. Explicit minimum sequence grants (USAGE, SELECT — NOT ALL) ONLY for sequences
  --    owned by the 50 migration-managed tables.
  FOR v_seq_rec IN
    SELECT DISTINCT n.nspname AS seq_schema, s.relname AS seq_name
    FROM pg_class s
    JOIN pg_namespace n ON n.oid = s.relnamespace
    JOIN pg_depend d ON d.objid = s.oid AND d.deptype = 'a'
    JOIN pg_class t ON t.oid = d.refobjid
    JOIN pg_namespace tn ON tn.oid = t.relnamespace
    WHERE s.relkind = 'S'
      AND n.nspname = 'public'
      AND tn.nspname = 'public'
      AND t.relname = ANY(ARRAY[
        'sf_shipping_settings', 'sf_shipping_zones', 'sf_shipping_rate_slabs',
        'sf_customer_addresses', 'sf_razorpay_webhook_events', 'sf_payment_intents',
        'sf_coupon_redemptions', 'sf_coupon_events', 'sf_offers', 'sf_refunds',
        'sf_shipments', 'sf_order_events', 'sf_notification_events', 'sf_store_settings',
        'sf_homepage_sections', 'sf_video_reviews', 'sf_review_helpful_votes',
        'sf_newsletter_subscribers', 'sf_feature_controls', 'sf_partners',
        'sf_commission_settings', 'sf_partner_settlements', 'sf_seller_suborders',
        'sf_inventory_history', 'sf_settlement_suborder_links', 'sf_commission_history',
        'sf_marketplace_policy_controls', 'sf_seller_price_submissions',
        'sf_price_revision_history', 'sf_partner_order_alerts', 'sf_push_subscriptions',
        'sf_partner_documents', 'sf_partner_activity_logs', 'sf_admin_notifications',
        'sf_partner_notifications', 'sf_referral_settings', 'sf_referral_accounts',
        'sf_referrals', 'sf_reward_ledger', 'sf_reward_reservations',
        'sf_user_notifications', 'sf_customer_wishlist', 'sf_customer_preferences',
        'sf_customer_gift_profiles', 'sf_support_tickets', 'sf_support_ticket_messages',
        'sf_partner_bank_accounts', 'sf_product_import_batches', 'sf_product_history',
        'sf_halwa_book_store'
      ])
  LOOP
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I.%I TO service_role', v_seq_rec.seq_schema, v_seq_rec.seq_name);
  END LOOP;
END
$$;

COMMIT;

-- Notify PostgREST schema cache to reload immediately
NOTIFY pgrst, 'reload schema';


-- ============================================================================
-- ROLLBACK & RECOVERY STRATEGY (MANUAL ONLY — DO NOT RUN UNINTENTIONALLY)
-- ============================================================================
-- WARNING:
--   1. NEVER execute rollback statements without a fresh verified database backup.
--   2. NEVER drop or alter existing columns on the 12 pre-existing live tables
--      (addresses, categories, orders, products, profiles, sf_audit_events,
--      sf_category_seller_access, sf_coupons, sf_product_events,
--      sf_product_managers, sf_product_reviews, sf_profiles), because live
--      customer orders, products, and reviews depend on them.
--   3. Prefer Supabase Point-in-Time Recovery (PITR) or restoring the
--      pre-migration backup if a full rollback is required.
--
-- Targeted Section 20 rollback ONLY (non-destructive; keeps tables & data intact):
--   BEGIN;
--     DROP TRIGGER IF EXISTS trg_sf_user_notifications_protect_immutable_fields ON public.sf_user_notifications;
--     DROP TRIGGER IF EXISTS trg_sf_partner_notifications_protect_immutable_fields ON public.sf_partner_notifications;
--     DROP TRIGGER IF EXISTS trg_sf_product_history_immutable ON public.sf_product_history;
--     DROP TRIGGER IF EXISTS trg_sf_product_history_no_truncate ON public.sf_product_history;
--     DROP TRIGGER IF EXISTS trg_sf_partner_activity_logs_immutable ON public.sf_partner_activity_logs;
--     DROP TRIGGER IF EXISTS trg_sf_partner_activity_logs_no_truncate ON public.sf_partner_activity_logs;
--     DROP TRIGGER IF EXISTS trg_sf_reward_ledger_immutable ON public.sf_reward_ledger;
--     DROP TRIGGER IF EXISTS trg_sf_reward_ledger_no_truncate ON public.sf_reward_ledger;
--     DROP FUNCTION IF EXISTS public.sf_guard_user_notification_update();
--     DROP FUNCTION IF EXISTS public.sf_guard_partner_notification_update();
--     DROP FUNCTION IF EXISTS public.sf_block_audit_ledger_mutation();
--     DROP FUNCTION IF EXISTS public.sf_block_reward_ledger_mutation();
--   COMMIT;
-- ============================================================================
