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
