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
begin
  if to_regclass('public.products') is not null then
    for v_cat in
      select distinct btrim(category) as cat_name
      from public.products
      where category is not null
        and btrim(category) <> ''
        and deleted_at is null
      order by 1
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
  end if;

  if not exists (select 1 from public.categories where lower(slug) = 'halwa') then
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
