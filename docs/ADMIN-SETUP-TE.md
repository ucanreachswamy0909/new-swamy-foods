# SWAMY FOODS — Admin / Retail / Business Partner setup

## Important status
This is an additive first-phase access and analytics foundation, not a claim that every business feature is production-ready. Existing checkout, Razorpay, saved addresses and order pages have not been end-to-end certified. Keep the original project backup.

## 1. Keep secrets private
The supplied archive included `.env.local`. It has deliberately been omitted from this output ZIP. Never commit `.env.local` to Git or send it in a public support request. Since credentials were included in an uploaded archive, rotate the Supabase service-role key and Razorpay secret before production use if they were real, even if you believed they were test credentials.

Create `.env.local` on your own computer from `.env.example` and paste the current test keys yourself.

## 2. Apply database migration
In Supabase Dashboard → SQL Editor, review and run `database/003_admin_roles_analytics.sql` against the correct project. This creates:
- `sf_profiles` with `admin`, `retail`, `business_partner` roles
- `sf_audit_events` for login/activity events
- `sf_product_events` for product view/search/cart interest events
- a signup trigger that assigns new accounts the least-privileged `retail` role

The migration is additive and does not change your existing `orders`, `products`, address, or payment tables. Still run it in a test project first and verify the result.

## 3. Assign admin and partner roles
First create your account through the website's Register page and verify the account exists in Supabase Authentication → Users. Then run SQL with the correct email:

```sql
-- Make your own already-registered account an admin:
insert into public.sf_profiles (user_id, full_name, role, is_active)
select id, coalesce(raw_user_meta_data->>'full_name','Swamy'), 'admin', true
from auth.users
where lower(email) = lower('YOUR-ADMIN-EMAIL')
on conflict (user_id) do update set role='admin', is_active=true, updated_at=now();

-- After a partner has registered, assign their role:
insert into public.sf_profiles (user_id, full_name, role, business_name, is_active)
select id, coalesce(raw_user_meta_data->>'full_name',''), 'business_partner', 'PARTNER BUSINESS NAME', true
from auth.users
where lower(email) = lower('PARTNER-EMAIL')
on conflict (user_id) do update set role='business_partner', business_name='PARTNER BUSINESS NAME', is_active=true, updated_at=now();
```

Replace the sample emails and business name. Never grant admin role to a public signup automatically.

## 4. Start locally
1. Extract the ZIP to a new folder.
2. Copy `.env.example` to `.env.local` and add your own keys.
3. Open a terminal in the project folder.
4. Run `npm install`.
5. Run `npm run dev`.
6. Open `http://localhost:3000/login`.

## 5. Admin dashboard
Sign in with the account assigned `admin`. The `/admin` API checks the Supabase user token and the server-side role before returning analytics. It includes last-30-day activity, IPs seen by the app, registered profiles, recent orders and product events.

Limitations to understand:
- The IP shown is the IP forwarded by the hosting platform and may be missing or affected by proxy configuration. It is not GPS location.
- Exact GPS coordinates are stored only if a future client explicitly requests location and the user grants permission. This package does not silently collect GPS.
- IP-to-city/region/country lookup needs a trusted Geo-IP provider and its credentials; no provider is configured, so location columns may be empty.
- The login page sends login success/failure events. Product interest rows are saved when the `/api/analytics/event` endpoint is called, but existing product/search/cart components have not all been wired to call it yet. Dashboard data will therefore be incomplete until that integration is completed.
- This package does not yet implement partner wholesale price lists, partner order approvals, staff permissions, or all product-management controls.
- Existing order API GET/PATCH and payment verification need a separate security review before production. Do not launch real payments until payment signatures, server-calculated totals, duplicate payment protection, stock reservation and order ownership are tested.

## 6. Test checklist
- New retail registration creates a retail profile.
- Retail user cannot access `/api/admin/analytics`.
- Business partner user cannot access `/api/admin/analytics`.
- Only the account manually assigned `admin` can fetch analytics.
- Dashboard reports migration errors clearly when tables are missing.
- Test checkout and orders in Razorpay test mode and a separate Supabase test project before deployment.

## Business Partner portal (new)

- Run `database/004_partner_products_auth.sql` only after `003_admin_roles_analytics.sql` and after confirming your `products` table exists with `id`, `name`, `description`, `price`, `stock`, `image_url`, `category`, and `is_active` columns.
- Partner signup: `/partner-register`; partner login: `/partner-login`; dashboard: `/partner`.
- New partner accounts are intentionally created as `business_partner` but `is_active=false`. Admin approval is required before the partner can manage products. To approve after checking the business, use Supabase SQL Editor and replace the email below:

```sql
update public.sf_profiles p
set is_active = true
from auth.users u
where p.user_id = u.id
  and u.email = 'PARTNER_EMAIL_HERE'
  and p.role = 'business_partner';
```

- Partners can create their own products, edit price/name/description/category/image, update stock quantity, mark stock as zero, and hide/unhide products. API writes are scoped to `owner_id`; partners cannot edit products owned by another partner. Admin-created catalog products keep `owner_id` NULL.
- Retail sign-in: `/login` supports email/password, Google OAuth, and SMS OTP. Configure Google provider and callback URL in Supabase Auth. SMS OTP requires phone auth enabled and an SMS provider configured in Supabase; it will not work until those are configured. Retail signup is `/register`.
- This is a seller catalog foundation, not yet a full marketplace settlement engine. Seller-specific payouts, commissions, shipping/returns, partner order filtering and legal/KYC approval workflows still need business rules and end-to-end payment tests before real orders are accepted.
