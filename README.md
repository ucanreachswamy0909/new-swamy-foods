# MADUGULA HALWA — SWAMY FOODS (Next.js 16)

This project is an upgraded version of the supplied backup. It keeps the existing cart, checkout, address form, Supabase client, invoice files and order screens, and adds a storefront, product detail pages, role-aware login, admin product controls, and an analytics foundation.

## Before you start

1. Keep a copy of the original project. Do not overwrite your only working folder.
2. The ZIP intentionally does **not** contain `.env.local`, `.git`, `node_modules`, or `.next`.
3. Copy `.env.example` to `.env.local` and enter your own keys locally.
4. Because credentials were present in the uploaded archive, rotate the Supabase service-role key and Razorpay secret if they were real credentials. Treat test keys as private too.

## Install and run on Windows

1. Extract this ZIP to a new folder, for example `F:\swamy-foods-final`.
2. Copy `.env.example` to `.env.local` in that folder.
3. Open PowerShell in the project folder.
4. Run `npm install`.
5. Run `npm run dev`.
6. Open `http://localhost:3000`.

If `npm run dev` shows an error, copy the entire terminal error text and send it for diagnosis. Do not type JavaScript such as `router.push(...)` into PowerShell.

## Environment variables

Set these in your local `.env.local`:
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server only; never prefix with `NEXT_PUBLIC_`)
- `NEXT_PUBLIC_RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET` (server only)
- `INVOICE_SECRET`
- `NEXT_PUBLIC_SITE_URL`

Never commit or upload `.env.local`. Do not paste secret values into chat.

## Database migration and roles

Review `database/003_admin_roles_analytics.sql`, then run it in the intended Supabase project's SQL Editor. This adds:
- `sf_profiles`: admin, retail, and business_partner roles
- `sf_audit_events`: sign-in and route/activity logs
- `sf_product_events`: product views, searches, add-to-cart and buy-now events
- a trigger assigning new signups the least-privileged `retail` role

After registering your own account, promote it to admin using the SQL in `docs/ADMIN-SETUP-TE.md`. Promote partner accounts manually. Never let public registration choose its own role.

## Main routes

- `/` storefront
- `/shop` product listing and search
- `/products/[id]` product details, add-to-cart and buy-now
- `/cart` existing cart
- `/checkout` existing checkout with server-calculated Razorpay order amount and payment signature verification
- `/orders` payment/order confirmation
- `/login`, `/register`
- `/account` retail landing page
- `/partner` business partner landing page
- `/admin` analytics dashboard
- `/admin/products` add/edit/hide products and manage stock
- `/admin/orders` existing order management (admin API protection added)

## Important production limitations

This is a meaningful implementation package, but I cannot honestly certify it as production-ready without running it against your actual Supabase schema, payment account and deployment. Specifically:
- The checkout/order API assumes the `products` table has `id`, `name`, `price`, `stock`, `is_active` and optionally `image_url`/`category`, and the `orders` table has the columns used by the existing code. Verify these against the real database.
- Stock is checked before payment creation, but atomic inventory reservation/decrement and payment reconciliation for late/failed payments still need to be implemented and tested before real-money launch.
- The current order schema does not associate each order with a signed-in user, so customer order history is not available yet.
- The business partner page and role are present, but partner-specific wholesale pricing, partner approvals, partner order limits and partner invoices are not implemented.
- Analytics records login attempts, product-card clicks/views, searches and add-to-cart events where wired. Any product/search/cart UI not using the tracking endpoint will not appear in the dashboard.
- The dashboard can show the IP address received by the server. City/country from IP needs a trusted Geo-IP service. GPS is not silently collected; precise coordinates must only be added with explicit user permission.
- Admin API checks are implemented for analytics, product mutations, and order reads/status updates. Review all other APIs and invoice access before public deployment.
- Payment signature and amount verification are implemented, but full test-mode checkout must be exercised against the live test project before launch.

## Test checklist before launch

- Register a retail user; verify `sf_profiles` has role `retail`.
- Promote your account to `admin` using the setup SQL; sign in and open `/admin`.
- Confirm retail and partner accounts receive HTTP 403 from `/api/admin/analytics`.
- Add a test product in `/admin/products`, edit its price/stock, hide it, then show it.
- Test cart quantity changes, saved addresses, checkout validation and Razorpay test payment.
- Confirm payment signature verification, order row, order status update, invoice, duplicate-payment handling and stock behavior.
- Test mobile layout, refresh routes and production build in a test environment.

### Partner & retail account flows
- Retail login/signup: `/login`, `/register` (email/password, Google OAuth, SMS OTP UI).
- Business partner application/login: `/partner-register`, `/partner-login`; dashboard: `/partner`.
- Apply SQL migrations `003_admin_roles_analytics.sql` and `004_partner_products_auth.sql` in Supabase SQL Editor. Partner accounts require explicit admin activation. See `docs/ADMIN-SETUP-TE.md`.

## Current implementation package

See `docs/IMPLEMENTATION-STATUS.md` for the exact features added and the controls that remain incomplete. Dynamic categories require the migration in `database/migrations/20261023_dynamic_categories.sql` to be reviewed against your actual Supabase schema and tested in staging before production use. No live database migration was run while preparing this ZIP.

Run local checks with:

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run dev
```

The optional partner location check-in is user-initiated and one-time. It is not background tracking. Passkey/WebAuthn, active session revocation, and automatic location retention are not implemented in this package.
