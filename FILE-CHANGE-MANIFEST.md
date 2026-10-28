# File change manifest

Compared with the uploaded source archive, this working copy includes the previously implemented homepage and the following additional changes in this package:

## Added
- `app/admin/categories/page.tsx` — category management UI.
- `app/api/admin/categories/route.ts` — admin-protected category CRUD API (create, read, update; no category deletion endpoint).
- `app/api/seller/categories/route.ts` — permitted categories for active seller/retailer profiles.
- `app/api/location/check-in/route.ts` — explicit one-time location check-in endpoint.
- `components/location/VoluntaryLocationCheckIn.tsx` — consent-based check-in UI.
- `lib/category-permissions.ts` — server-side seller category authorization helper.
- `app/privacy/page.tsx` — privacy notice with known limitations.
- `database/migrations/20261023_dynamic_categories.sql` — additive category/seller-access migration draft, not executed.
- `database/maintenance/redact-location-after-90-days.sql` — manual retention example, not executed.
- `.env.example` — safe placeholder variable names only.
- `tests/project-smoke.test.mjs` — static source smoke tests.
- `docs/INSTALLATION.md`, `docs/CATEGORY-MIGRATION.md`, `docs/PRIVACY-AND-SECURITY.md`, `docs/ROLLBACK.md`, `docs/IMPLEMENTATION-STATUS.md`.

## Modified
- `app/page.tsx` — premium responsive homepage; uses existing product, category, and approved-review helpers; displays user-provided Modha Kondamma Ammavaru photo; category key fallback bug fixed.
- `app/globals.css` — heritage theme and responsive/focus/reduced-motion styles.
- `app/shop/page.tsx` — reads category query parameter for filtering.
- `lib/categories.ts` — safe category retrieval and visibility filtering.
- `lib/homepage-data.ts` — approved public review query.
- `app/admin/page.tsx` — category navigation link and map link/accuracy display for consented coordinates.
- `app/api/products/route.ts` — seller category permission validation on product create/category changes; existing product ownership check retained.
- `app/partner/page.tsx` — authorized category selector and optional one-time location check-in.
- `package.json` — adds `typecheck` and `test` scripts.
- `README.md` — implementation status and local commands.

## Preserved
- Existing checkout, order, payment, cart, product detail, customer account, login, partner, invoice, and existing database migration files are included from the source working copy.
- `.env.local`, `node_modules`, `.next`, and live customer/database exports are excluded from the package.

## Added for Windows dependency/build recovery
- `SETUP-WINDOWS.bat` — first-time install, type-check, smoke-test, and production-build runner.
- `VERIFY-WINDOWS.bat` — reruns verification after dependencies are installed.
- `docs/INSTALLATION-TE.md` — simple Telugu Windows setup instructions.
- `docs/NEXT-NOT-FOUND-TE.md` — explains why `.next.zip` does not install Next.js and how to recover.
