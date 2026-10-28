-- SWAMY FOODS role access and privacy-aware analytics.
-- Run in Supabase SQL Editor only after reviewing your existing schema.
create table if not exists public.sf_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  role text not null default 'retail' check (role in ('admin','retail','business_partner')),
  business_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sf_audit_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  route text,
  details jsonb not null default '{}'::jsonb,
  ip_address inet,
  user_agent text,
  country text,
  region text,
  city text,
  latitude double precision,
  longitude double precision,
  location_consent boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists sf_audit_events_created_idx on public.sf_audit_events(created_at desc);
create index if not exists sf_audit_events_user_idx on public.sf_audit_events(user_id, created_at desc);
create index if not exists sf_audit_events_type_idx on public.sf_audit_events(event_type, created_at desc);

create table if not exists public.sf_product_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('view','search','add_to_cart','buy_now')),
  product_id text,
  product_name text,
  search_term text,
  route text,
  created_at timestamptz not null default now()
);
create index if not exists sf_product_events_created_idx on public.sf_product_events(created_at desc);
create index if not exists sf_product_events_product_idx on public.sf_product_events(product_id, created_at desc);

alter table public.sf_profiles enable row level security;
alter table public.sf_audit_events enable row level security;
alter table public.sf_product_events enable row level security;

-- Browser users can only read their own profile. Role writes are server/admin only.
drop policy if exists "sf_profiles_select_own" on public.sf_profiles;
create policy "sf_profiles_select_own" on public.sf_profiles
for select to authenticated using (user_id = auth.uid());

drop policy if exists "sf_product_events_insert_own_or_guest" on public.sf_product_events;
create policy "sf_product_events_insert_own_or_guest" on public.sf_product_events
for insert to anon, authenticated with check (user_id is null or user_id = auth.uid());

-- No browser policies for audit events: writes/reads go through server routes using service role.
-- Do not expose SUPABASE_SERVICE_ROLE_KEY to the browser.


-- New signups receive the least-privileged retail role. Admin/partner roles must be assigned by an admin.
create or replace function public.sf_create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.sf_profiles(user_id, full_name, role)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''), 'retail')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists sf_on_auth_user_created on auth.users;
create trigger sf_on_auth_user_created
after insert on auth.users
for each row execute procedure public.sf_create_profile_for_new_user();
