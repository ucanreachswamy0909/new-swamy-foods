# Dynamic categories migration — review before applying

The file `database/migrations/20261023_dynamic_categories.sql` is an additive migration draft. It is **not executed automatically** and was not run against the live Supabase project.

## Before applying

1. Open Supabase → SQL Editor and inspect the existing `public.categories` table, column types, existing RLS policies, and duplicate names/slugs.
2. Export a schema-only backup or otherwise confirm a recovery plan. Do not export production customer data into this project ZIP.
3. Check that `public.sf_profiles` exists and has `user_id`, `role`, and `is_active` columns, as expected by the existing app.
4. Review the migration against the actual schema. In particular, inspect the existing `categories.id` type and policies before running it.
5. Run first in a non-production Supabase project. Verify that public users can only read active/published categories and admins can manage categories.
6. Only then plan a production change window and backup.

## What it adds

- Category metadata: slug, description, image URL, publication/visibility flags, display order, featured flag, seller access mode, timestamps.
- `sf_category_seller_access` mapping for categories restricted to selected seller/retailer accounts.
- RLS policies for public read of published/active categories, admin writes, and seller access-list reads.

The migration does not delete products or orders. It does not add a foreign key from products to categories because the existing `products.category` field is a text field and changing that relationship safely requires a separate data migration plan.

## Image upload

The current category form accepts a public HTTP(S) image URL. Supabase Storage upload is not implemented in this version; do not paste private signed URLs that expire.

## Existing product category text

The current product schema uses a text `products.category` value. This migration does not rewrite or delete product rows and does not add a foreign key to products. If an administrator renames a category, existing products may continue to carry the previous category text until those products are reassigned. Review and reassign affected products deliberately; a normalized `category_id` relationship requires a separate backward-compatible migration after inspecting the live schema.
