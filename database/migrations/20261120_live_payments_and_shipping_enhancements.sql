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
--   - Independent gift packaging fee verification
--   - Strict Shiprocket verified_courier_api + positive shipping + sf_payment_intents verification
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
  v_db_subtotal numeric := 0;
  v_db_discount numeric := 0;
  v_default_product_weight integer := 500;
  v_std_pack_grams integer := 100;
  v_add_pack_grams integer := 0;
  v_gift_pack_grams integer := 150;
  v_gift_pack_charge numeric := 0;
  v_unit_weight integer := 500;
  v_name_weight_match text[];
  v_db_product_weight_grams integer := 0;
  v_db_packaging_weight_grams integer := 0;
  v_db_total_weight_grams integer := 0;
  v_rate_source text;
  v_courier_name text;
  v_dest_pincode text;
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

  -- Serialize concurrent callers (browser callback + Razorpay webhook) for the same payment ID
  perform pg_advisory_xact_lock(hashtext(btrim(p_razorpay_payment_id)));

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

  -- Reject unverified shipping source, missing courier, or free-shipping bypass
  v_rate_source := lower(coalesce(btrim(p_shipping_details->>'rate_source'), ''));
  v_courier_name := btrim(coalesce(p_shipping_details->>'courier_name', ''));
  v_dest_pincode := coalesce(nullif(btrim(p_destination_pincode), ''), btrim(coalesce(p_pincode, '')));

  if v_rate_source <> 'verified_courier_api' or v_courier_name = '' then
    return jsonb_build_object(
      'success', false,
      'error', 'Verified Shiprocket live courier quote is required.'
    );
  end if;

  if lower(coalesce(btrim(p_shipping_details->>'free_shipping_applied'), 'false')) = 'true' then
    return jsonb_build_object(
      'success', false,
      'error', 'Automatic free shipping is disabled.'
    );
  end if;

  -- Validate subtotal, discount, positive live shipping, packaging, and total
  if p_subtotal_amount is null
    or p_subtotal_amount <= 0
    or coalesce(p_discount_amount, 0) < 0
    or coalesce(p_discount_amount, 0) > p_subtotal_amount
    or p_shipping_amount is null
    or p_shipping_amount <= 0 then
    return jsonb_build_object(
      'success', false,
      'error', 'Invalid subtotal, discount, or live shipping amount.'
    );
  end if;

  v_packaging_type := lower(coalesce(nullif(btrim(p_shipping_details->>'packaging_type'), ''), 'standard'));
  if v_packaging_type not in ('standard', 'gift') then
    return jsonb_build_object(
      'success', false,
      'error', 'Invalid packaging type.'
    );
  end if;

  begin
    v_packaging_charge := coalesce(nullif(btrim(p_shipping_details->>'packaging_charge'), '')::numeric, 0);
    v_cod_charge := coalesce(nullif(btrim(p_shipping_details->>'cod_charge'), '')::numeric, 0);
  exception
    when invalid_text_representation then
      return jsonb_build_object(
        'success', false,
        'error', 'Invalid packaging or COD charge.'
      );
  end;

  if v_packaging_charge < 0 or v_cod_charge < 0 then
    return jsonb_build_object(
      'success', false,
      'error', 'Invalid packaging or COD charge.'
    );
  end if;

  -- Load server-side shipping settings
  select * into v_settings
  from public.sf_shipping_settings
  where id = 'default'
  limit 1;

  if found then
    v_default_product_weight := coalesce(v_settings.default_product_weight_grams, 500);
    v_std_pack_grams := coalesce(v_settings.packaging_weight_grams, 100);
    v_add_pack_grams := coalesce(v_settings.additional_packaging_weight_grams, 0);
    v_gift_pack_grams := coalesce(v_settings.gift_packaging_extra_grams, 150);
    v_gift_pack_charge := coalesce(v_settings.gift_packaging_charge, 0);
  end if;

  v_expected_packaging_charge := case
    when v_packaging_type = 'gift' then round(v_gift_pack_charge::numeric, 2)
    else 0::numeric
  end;

  if round(v_packaging_charge::numeric, 2) <> v_expected_packaging_charge then
    return jsonb_build_object(
      'success', false,
      'error', 'Packaging charge does not match server shipping settings.'
    );
  end if;

  -- Single-counted parcel packaging weight
  v_db_packaging_weight_grams := v_std_pack_grams + v_add_pack_grams + case
    when v_packaging_type = 'gift' then v_gift_pack_grams
    else 0
  end;

  -- Subtransaction: any exception automatically rolls back ALL stock, coupon, and order mutations
  begin
    -- Cross-check server-recorded payment intent to ensure verified Shiprocket quote was NOT forged
    select * into v_intent
    from public.sf_payment_intents
    where razorpay_order_id = p_razorpay_order_id
    for update;

    if not found then
      raise exception using errcode = 'P0001', message = 'Server payment intent not found for this Razorpay order.';
    end if;

    if v_intent.user_id <> p_user_id then
      raise exception using errcode = 'P0001', message = 'Payment intent user mismatch.';
    end if;

    if coalesce(nullif(btrim(v_intent.destination_pincode), ''), btrim(v_intent.pincode)) <> v_dest_pincode then
      raise exception using errcode = 'P0001', message = 'Delivery PIN code does not match verified payment intent.';
    end if;

    if lower(coalesce(btrim(v_intent.shipping_details->>'rate_source'), '')) <> 'verified_courier_api'
      or btrim(coalesce(v_intent.shipping_details->>'courier_name', '')) <> v_courier_name then
      raise exception using errcode = 'P0001', message = 'Courier quote does not match server-verified payment intent.';
    end if;

    if round(v_intent.shipping_amount::numeric, 2) <> round(p_shipping_amount::numeric, 2)
      or round(v_intent.packaging_charge::numeric, 2) <> round(v_expected_packaging_charge::numeric, 2)
      or round(v_intent.total_amount::numeric, 2) <> round(p_total_amount::numeric, 2) then
      raise exception using errcode = 'P0001', message = 'Order amounts do not match server-verified payment intent.';
    end if;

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

      select id, name, price, stock, is_active, deleted_at, sf_accepting_orders, sf_out_of_stock, sf_weight_grams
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

      if v_prod.sf_weight_grams is not null and v_prod.sf_weight_grams > 0 then
        v_unit_weight := v_prod.sf_weight_grams;
      else
        v_name_weight_match := regexp_match(
          lower(coalesce(v_prod.name, '')),
          '(\d+(?:\.\d+)?)\s*(kg|kgs|kilogram|kilograms|g|gm|gms|gram|grams)\y'
        );
        if v_name_weight_match is not null then
          if left(v_name_weight_match[2], 1) = 'k' then
            v_unit_weight := greatest(1, round((v_name_weight_match[1]::numeric) * 1000)::integer);
          else
            v_unit_weight := greatest(1, round(v_name_weight_match[1]::numeric)::integer);
          end if;
        else
          v_unit_weight := v_default_product_weight;
        end if;
      end if;

      v_db_product_weight_grams := v_db_product_weight_grams + (v_unit_weight * v_agg.total_qty);

      if v_prod.stock is not null then
        if v_prod.stock <= 0 or v_prod.stock < v_agg.total_qty then
          raise exception using errcode = 'P0001', message = format('Not enough stock for %s.', v_prod.name);
        end if;
      end if;
    end loop;

    v_db_subtotal := round(v_db_subtotal::numeric, 2);
    if v_db_subtotal <> round(p_subtotal_amount::numeric, 2)
      or v_db_subtotal <> round(v_intent.subtotal_amount::numeric, 2) then
      raise exception using errcode = 'P0001', message = 'Order subtotal does not match current product prices.';
    end if;

    v_db_total_weight_grams := v_db_product_weight_grams + v_db_packaging_weight_grams;
    if coalesce(p_product_weight_grams, 0) > 0 and p_product_weight_grams <> v_db_product_weight_grams then
      raise exception using errcode = 'P0001', message = 'Product weight mismatch with database product weights.';
    end if;
    if coalesce(p_packaging_weight_grams, 0) > 0 and p_packaging_weight_grams <> v_db_packaging_weight_grams then
      raise exception using errcode = 'P0001', message = 'Packaging weight mismatch with server shipping settings.';
    end if;
    if coalesce(p_total_weight_grams, 0) > 0 and p_total_weight_grams <> v_db_total_weight_grams then
      raise exception using errcode = 'P0001', message = 'Total parcel weight mismatch with server-calculated weight.';
    end if;

    -- Independently recalculate and validate coupon discount from sf_coupons
    if p_coupon_code is null or btrim(p_coupon_code) = '' then
      if round(coalesce(p_discount_amount, 0)::numeric, 2) <> 0 then
        raise exception using errcode = 'P0001', message = 'Discount amount requires a valid coupon code.';
      end if;
      v_db_discount := 0;
    else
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

      if v_coupon.min_order_amount is not null and v_db_subtotal < v_coupon.min_order_amount then
        raise exception using errcode = 'P0001', message = 'Minimum order amount not met for this coupon.';
      end if;

      if v_coupon.discount_value is null or v_coupon.discount_value <= 0 then
        raise exception using errcode = 'P0001', message = 'Coupon discount configuration is invalid.';
      end if;

      if lower(coalesce(v_coupon.discount_type, '')) = 'percentage' then
        if v_coupon.discount_value > 100 then
          raise exception using errcode = 'P0001', message = 'Coupon percentage is invalid.';
        end if;
        v_db_discount := round(((v_db_subtotal * v_coupon.discount_value) / 100.0)::numeric, 2);
      elsif lower(coalesce(v_coupon.discount_type, '')) in ('fixed', 'flat') then
        v_db_discount := least(v_db_subtotal, round(v_coupon.discount_value::numeric, 2));
      else
        raise exception using errcode = 'P0001', message = 'Unsupported coupon discount type.';
      end if;

      if v_coupon.max_discount is not null then
        if v_coupon.max_discount < 0 then
          raise exception using errcode = 'P0001', message = 'Coupon maximum discount is invalid.';
        end if;
        v_db_discount := least(v_db_discount, round(v_coupon.max_discount::numeric, 2));
      end if;

      v_db_discount := round(least(v_db_subtotal, greatest(0::numeric, v_db_discount))::numeric, 2);

      if v_db_subtotal - v_db_discount <= 0 then
        raise exception using errcode = 'P0001', message = 'Discounted order subtotal must be greater than zero.';
      end if;

      if abs(round(coalesce(p_discount_amount, 0)::numeric, 2) - v_db_discount) > 0.01 then
        raise exception using errcode = 'P0001', message = 'Discount amount does not match server-calculated coupon discount.';
      end if;
    end if;

    if abs(round(v_intent.discount_amount::numeric, 2) - v_db_discount) > 0.01 then
      raise exception using errcode = 'P0001', message = 'Discount mismatch with server payment intent.';
    end if;

    v_expected_total := round(
      (v_db_subtotal - v_db_discount + p_shipping_amount + v_expected_packaging_charge + v_cod_charge)::numeric,
      2
    );

    if p_total_amount is null
      or p_total_amount <= 0
      or round(p_total_amount::numeric, 2) <> v_expected_total then
      raise exception using errcode = 'P0001', message = 'Order total mismatch with subtotal, discount, and shipping charges.';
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
    returning * into v_order;

    update public.sf_payment_intents
    set status = 'completed',
        razorpay_payment_id = p_razorpay_payment_id,
        order_id = v_order.id::text,
        last_error = null,
        updated_at = now()
    where razorpay_order_id = p_razorpay_order_id;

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
