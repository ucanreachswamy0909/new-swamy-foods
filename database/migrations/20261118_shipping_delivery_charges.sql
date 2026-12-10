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
-- ---------------------------------------------------------------------------
create or replace function public.sf_record_paid_order_with_shipping(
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
  p_coupon_code text default null,
  p_shipping_amount numeric default 0,
  p_product_weight_grams integer default 0,
  p_packaging_weight_grams integer default 0,
  p_total_weight_grams integer default 0,
  p_pickup_pincode text default null,
  p_destination_pincode text default null,
  p_shipping_zone text default null,
  p_shipping_details jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing record;
  v_order record;
  v_item jsonb;
  v_agg record;
  v_prod record;
  v_qty_text text;
  v_qty integer;
  v_coupon record;
  v_coupon_count integer := 0;
  v_packaging_charge numeric := 0;
  v_expected_total numeric;
  v_current_stock numeric;
  v_db_subtotal numeric := 0;
  v_updated_rows integer := 0;
begin
  if coalesce(btrim(p_razorpay_payment_id), '') = ''
    or coalesce(btrim(p_razorpay_order_id), '') = ''
    or p_user_id is null then
    return jsonb_build_object(
      'success', false,
      'error', 'Missing verified payment or user reference.'
    );
  end if;

  -- Idempotency check by razorpay_payment_id before any validation or locks
  select * into v_existing
  from public.orders
  where razorpay_payment_id = p_razorpay_payment_id
  limit 1;

  if found then
    return jsonb_build_object(
      'success', true,
      'duplicate', true,
      'order', to_jsonb(v_existing)
    );
  end if;

  -- Strict cart items & quantity validation (no silent defaulting or clamping)
  if p_items is null
    or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) < 1
    or jsonb_array_length(p_items) > 50 then
    return jsonb_build_object(
      'success', false,
      'error', 'Cart items are required.'
    );
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object'
      or coalesce(btrim(v_item->>'id'), '') = ''
      or not (v_item ? 'quantity') then
      return jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    end if;

    v_qty_text := btrim(coalesce(v_item->>'quantity', ''));
    if v_qty_text !~ '^[0-9]+$' then
      return jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    end if;

    v_qty := v_qty_text::integer;
    if v_qty < 1 or v_qty > 99 then
      return jsonb_build_object(
        'success', false,
        'error', 'Cart contains an invalid product or quantity.'
      );
    end if;
  end loop;

  -- Validate subtotal, discount, shipping, packaging (counted once), and total
  if p_subtotal_amount is null
    or p_subtotal_amount <= 0
    or coalesce(p_discount_amount, 0) < 0
    or coalesce(p_discount_amount, 0) > p_subtotal_amount
    or coalesce(p_shipping_amount, 0) < 0 then
    return jsonb_build_object(
      'success', false,
      'error', 'Invalid subtotal, discount, or shipping amount.'
    );
  end if;

  begin
    v_packaging_charge := coalesce(nullif(btrim(p_shipping_details->>'packaging_charge'), '')::numeric, 0);
  exception
    when invalid_text_representation then
      return jsonb_build_object(
        'success', false,
        'error', 'Invalid packaging charge.'
      );
  end;

  if v_packaging_charge < 0 then
    return jsonb_build_object(
      'success', false,
      'error', 'Invalid packaging charge.'
    );
  end if;

  v_expected_total := round(
    (
      p_subtotal_amount
      - coalesce(p_discount_amount, 0)
      + coalesce(p_shipping_amount, 0)
      + v_packaging_charge
    )::numeric,
    2
  );

  if p_total_amount is null
    or p_total_amount <= 0
    or round(p_total_amount::numeric, 2) <> v_expected_total then
    return jsonb_build_object(
      'success', false,
      'error', 'Order total mismatch with subtotal, discount, and shipping charges.'
    );
  end if;

  -- Subtransaction: any exception automatically rolls back ALL stock, coupon, and order mutations
  begin
    -- PASS 1: Lock and validate ALL aggregated products BEFORE changing any stock
    for v_agg in
      select
        case
          when btrim(elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then lower(btrim(elem->>'id'))
          else btrim(elem->>'id')
        end as prod_id,
        sum((btrim(elem->>'quantity'))::integer)::integer as total_qty
      from jsonb_array_elements(p_items) as elem
      group by 1
      order by 1
    loop
      if v_agg.total_qty < 1 or v_agg.total_qty > 99 then
        raise exception using errcode = 'P0001', message = 'Total quantity for a product cannot exceed 99.';
      end if;

      select id, name, price, stock, is_active, deleted_at, sf_accepting_orders, sf_out_of_stock
      into v_prod
      from public.products
      where id::text = v_agg.prod_id
      for update;

      if not found then
        raise exception using errcode = 'P0001', message = format('Product %s not found.', v_agg.prod_id);
      end if;

      if v_prod.deleted_at is not null
        or v_prod.is_active is false
        or v_prod.sf_accepting_orders is false
        or v_prod.sf_out_of_stock is true then
        raise exception using errcode = 'P0001', message = format('Product %s is unavailable.', v_prod.name);
      end if;

      if v_prod.price is null or v_prod.price <= 0 then
        raise exception using errcode = 'P0001', message = format('Invalid price for %s.', v_prod.name);
      end if;

      v_db_subtotal := v_db_subtotal + (v_prod.price * v_agg.total_qty);

      if v_prod.stock is not null then
        if v_prod.stock <= 0 or v_prod.stock < v_agg.total_qty then
          raise exception using errcode = 'P0001', message = format('Not enough stock for %s.', v_prod.name);
        end if;
      end if;
    end loop;

    if round(v_db_subtotal, 2) <> round(p_subtotal_amount::numeric, 2) then
      raise exception using errcode = 'P0001', message = 'Order subtotal does not match current product prices.';
    end if;

    -- Validate and lock coupon BEFORE mutating ANY stock or coupon
    if p_coupon_code is not null and btrim(p_coupon_code) <> '' then
      select count(*) into v_coupon_count
      from public.sf_coupons
      where upper(code) = upper(btrim(p_coupon_code));

      if v_coupon_count > 1 then
        raise exception using errcode = 'P0001', message = 'Duplicate coupon codes need to be corrected by the administrator.';
      end if;

      select * into v_coupon
      from public.sf_coupons
      where upper(code) = upper(btrim(p_coupon_code))
      for update;

      if not found or v_coupon.is_active is not true then
        raise exception using errcode = 'P0001', message = 'Coupon is no longer active.';
      end if;

      if v_coupon.starts_at is not null and v_coupon.starts_at > now() then
        raise exception using errcode = 'P0001', message = 'Coupon is not yet active.';
      end if;

      if v_coupon.expires_at is not null and v_coupon.expires_at <= now() then
        raise exception using errcode = 'P0001', message = 'Coupon has expired.';
      end if;

      if v_coupon.usage_limit is not null and coalesce(v_coupon.usage_count, 0) >= v_coupon.usage_limit then
        raise exception using errcode = 'P0001', message = 'Coupon usage limit reached.';
      end if;

      if v_coupon.min_order_amount is not null and p_subtotal_amount < v_coupon.min_order_amount then
        raise exception using errcode = 'P0001', message = 'Minimum order amount not met for this coupon.';
      end if;
    end if;

    -- PASS 2: All validations passed. Perform mutations atomically.
    for v_agg in
      select
        case
          when btrim(elem->>'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then lower(btrim(elem->>'id'))
          else btrim(elem->>'id')
        end as prod_id,
        sum((btrim(elem->>'quantity'))::integer)::integer as total_qty
      from jsonb_array_elements(p_items) as elem
      group by 1
      order by 1
    loop
      select stock into v_current_stock
      from public.products
      where id::text = v_agg.prod_id;

      if v_current_stock is not null then
        update public.products
        set stock = v_current_stock - v_agg.total_qty
        where id::text = v_agg.prod_id
          and stock >= v_agg.total_qty;

        get diagnostics v_updated_rows = row_count;
        if v_updated_rows <> 1 then
          raise exception using errcode = 'P0001', message = 'Not enough stock to complete this order.';
        end if;
      end if;
    end loop;

    if p_coupon_code is not null and btrim(p_coupon_code) <> '' then
      update public.sf_coupons
      set usage_count = coalesce(usage_count, 0) + 1,
          updated_at = now()
      where id = v_coupon.id
        and (usage_limit is null or coalesce(usage_count, 0) < usage_limit);

      get diagnostics v_updated_rows = row_count;
      if v_updated_rows <> 1 then
        raise exception using errcode = 'P0001', message = 'Coupon usage limit reached.';
      end if;
    end if;

    insert into public.orders (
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
    values (
      p_user_id,
      p_customer_name,
      p_customer_mobile,
      p_address,
      p_city,
      p_state,
      p_pincode,
      p_items,
      p_subtotal_amount,
      p_discount_amount,
      nullif(btrim(coalesce(p_coupon_code, '')), ''),
      coalesce(p_shipping_amount, 0),
      coalesce(p_product_weight_grams, 0),
      coalesce(p_packaging_weight_grams, 0),
      coalesce(p_total_weight_grams, 0),
      p_pickup_pincode,
      coalesce(p_destination_pincode, p_pincode),
      p_shipping_zone,
      p_shipping_details,
      p_total_amount,
      p_razorpay_order_id,
      p_razorpay_payment_id,
      p_razorpay_signature,
      'paid',
      'confirmed'
    )
    returning * into v_order;

    return jsonb_build_object(
      'success', true,
      'duplicate', false,
      'order', to_jsonb(v_order)
    );
  exception
    when unique_violation then
      select * into v_existing
      from public.orders
      where razorpay_payment_id = p_razorpay_payment_id
      limit 1;

      if found then
        return jsonb_build_object(
          'success', true,
          'duplicate', true,
          'order', to_jsonb(v_existing)
        );
      end if;

      return jsonb_build_object(
        'success', false,
        'error', sqlerrm
      );
    when others then
      return jsonb_build_object(
        'success', false,
        'error', sqlerrm
      );
  end;
end;
$$;

revoke all on function public.sf_record_paid_order_with_shipping(
  text, text, text, text, text, text, jsonb, numeric, text, text, text,
  uuid, numeric, numeric, text, numeric, integer, integer, integer,
  text, text, text, jsonb
) from public, anon, authenticated;

grant execute on function public.sf_record_paid_order_with_shipping(
  text, text, text, text, text, text, jsonb, numeric, text, text, text,
  uuid, numeric, numeric, text, numeric, integer, integer, integer,
  text, text, text, jsonb
) to service_role;

