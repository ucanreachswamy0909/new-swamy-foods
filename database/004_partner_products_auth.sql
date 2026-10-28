-- Run after database/003_admin_roles_analytics.sql in Supabase SQL Editor.
-- Partners own only the products they create. Admin-owned catalog products keep owner_id NULL.
alter table public.products add column if not exists owner_id uuid references auth.users(id) on delete set null;
create index if not exists products_owner_id_idx on public.products(owner_id);

-- Partner signup requests start inactive. An administrator must approve the profile before access.
create or replace function public.sf_create_profile_for_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare requested_type text;
begin
  requested_type := coalesce(new.raw_user_meta_data->>'account_type','retail');
  if requested_type = 'business_partner' then
    insert into public.sf_profiles(user_id, full_name, business_name, role, is_active)
    values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''), coalesce(new.raw_user_meta_data->>'business_name',''), 'business_partner', false)
    on conflict (user_id) do nothing;
  else
    insert into public.sf_profiles(user_id, full_name, role, is_active)
    values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''), 'retail', true)
    on conflict (user_id) do nothing;
  end if;
  return new;
end; $$;

drop trigger if exists sf_on_auth_user_created on auth.users;
create trigger sf_on_auth_user_created after insert on auth.users for each row execute procedure public.sf_create_profile_for_new_user();
