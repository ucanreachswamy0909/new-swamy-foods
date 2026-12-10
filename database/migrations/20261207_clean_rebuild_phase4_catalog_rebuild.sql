-- ============================================================================
-- SWAMY FOODS — CLEAN REBUILD PHASE 4: CANONICAL PRODUCT CATALOGUE REBUILD
-- Target Existing Project: fhsjvhiwrlxwufidfuba (https://www.swamyfoods.co.in/)
--
-- RUN ONLY AFTER:
--   1. Phase 2 Backup verified (Supabase PITR/Snapshot + local SHA-256 export).
--   2. Phase 3 Cleanup SQL executed with explicit Owner approval.
--
-- WHAT THIS SCRIPT DOES:
--   * Idempotently recreates the canonical 20 SWAMY FOODS first-party products
--     (5 authentic Madugula Halwa varieties x 4 weights: 250g, 500g, 750g, 1kg).
--   * Preserves verified existing Storage image URLs in the `products` bucket.
--   * Fixes Phase 1 data anomalies:
--       - Mixed Dry Fruits 250g price normalized from 300.03 -> 300.
--       - Consistent category values per product family.
--       - Clean launch stock (100 units per SKU, adjustable in Admin).
--       - Complete parcel dimensions (L x B x H cm) for Shiprocket volumetric weight.
--   * Safe & idempotent: skips any product whose exact name already exists.
-- ============================================================================

BEGIN;

WITH canonical_catalog (
  name,
  description,
  category,
  price,
  sf_mrp,
  stock,
  sf_weight_grams,
  sf_variant_group,
  sf_halwa_type,
  sf_packaging,
  sf_length_cm,
  sf_breadth_cm,
  sf_height_cm,
  image_url
) AS (
  VALUES
    -- 1. MADUGULA NORMAL HALWA (4 weights)
    (
      'Madugula Normal Halwa - 250g',
      'Authentic traditional Madugula Halwa slow-cooked with pure cow ghee and sprouted wheat milk.',
      'Halwa',
      150, 300, 100, 250, 'madugula-halwa', 'normal', 'regular', 14, 10, 6,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-normal-halwa-250g.png.png'
    ),
    (
      'Madugula Normal Halwa - 500g',
      'Authentic traditional Madugula Halwa slow-cooked with pure cow ghee and sprouted wheat milk.',
      'Halwa',
      250, 500, 100, 500, 'madugula-halwa', 'normal', 'regular', 18, 12, 7,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-normal-halwa-250g.png.png'
    ),
    (
      'Madugula Normal Halwa - 750g',
      'Authentic traditional Madugula Halwa slow-cooked with pure cow ghee and sprouted wheat milk.',
      'Halwa',
      350, 700, 100, 750, 'madugula-halwa', 'normal', 'regular', 20, 14, 8,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/Madugula%20Normal%20Halwa%20750g.png'
    ),
    (
      'Madugula Normal Halwa - 1kg',
      'Authentic traditional Madugula Halwa slow-cooked with pure cow ghee and sprouted wheat milk.',
      'Halwa',
      500, 1000, 100, 1000, 'madugula-halwa', 'normal', 'regular', 22, 16, 9,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/Madugula%20Normal%20Halwa%201kg.png'
    ),

    -- 2. MADUGULA KAJU HALWA (4 weights)
    (
      'Madugula Kaju Halwa - 250g',
      'Rich Madugula Halwa generously loaded with roasted premium cashews (Kaju) and pure cow ghee.',
      'Halwa',
      200, 400, 100, 250, 'madugula-kaju-halwa', 'kaju', 'regular', 14, 10, 6,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-kaju-halwa-250g.png.png'
    ),
    (
      'Madugula Kaju Halwa - 500g',
      'Rich Madugula Halwa generously loaded with roasted premium cashews (Kaju) and pure cow ghee.',
      'Halwa',
      400, 800, 100, 500, 'madugula-kaju-halwa', 'kaju', 'regular', 18, 12, 7,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-kaju-halwa-500g.png.png'
    ),
    (
      'Madugula Kaju Halwa - 750g',
      'Rich Madugula Halwa generously loaded with roasted premium cashews (Kaju) and pure cow ghee.',
      'Halwa',
      600, 1200, 100, 750, 'madugula-kaju-halwa', 'kaju', 'regular', 20, 14, 8,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-kaju-halwa-750g.png.png'
    ),
    (
      'Madugula Kaju Halwa - 1kg',
      'Rich Madugula Halwa generously loaded with roasted premium cashews (Kaju) and pure cow ghee.',
      'Halwa',
      800, 1600, 100, 1000, 'madugula-kaju-halwa', 'kaju', 'regular', 22, 16, 9,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-kaju-halwa-1kg.png.png'
    ),

    -- 3. MADUGULA BADAM HALWA (4 weights)
    (
      'Madugula Badam Halwa - 250g',
      'Signature Madugula Halwa enriched with hand-selected California almonds (Badam) and pure ghee.',
      'Halwa',
      250, 500, 100, 250, 'madugula-badam-halwa', 'badam', 'regular', 14, 10, 6,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-badam-halwa-250g.png'
    ),
    (
      'Madugula Badam Halwa - 500g',
      'Signature Madugula Halwa enriched with hand-selected California almonds (Badam) and pure ghee.',
      'Halwa',
      500, 1000, 100, 500, 'madugula-badam-halwa', 'badam', 'regular', 18, 12, 7,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-badam-halwa-500g.png'
    ),
    (
      'Madugula Badam Halwa - 750g',
      'Signature Madugula Halwa enriched with hand-selected California almonds (Badam) and pure ghee.',
      'Halwa',
      750, 1500, 100, 750, 'madugula-badam-halwa', 'badam', 'regular', 20, 14, 8,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-badam-halwa-750g.png'
    ),
    (
      'Madugula Badam Halwa - 1kg',
      'Signature Madugula Halwa enriched with hand-selected California almonds (Badam) and pure ghee.',
      'Halwa',
      1000, 2000, 100, 1000, 'madugula-badam-halwa', 'badam', 'regular', 22, 16, 9,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-badam-halwa-1kg.png'
    ),

    -- 4. MADUGULA MIXED DRY FRUITS HALWA (4 weights — 250g fixed to clean ₹300)
    (
      'Madugula Mixed Dry Fruits Halwa - 250g',
      'Royal Madugula Halwa crafted with almonds, cashews, pistachios, and pure cow ghee.',
      'mixed-dry-fruits-halwa',
      300, 600, 100, 250, 'madugula-mixed-dry-fruits-halwa', 'mixed_dry_fruits', 'regular', 14, 10, 6,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-mixed-dry-fruits-halwa-250g.png'
    ),
    (
      'Madugula Mixed Dry Fruits Halwa - 500g',
      'Royal Madugula Halwa crafted with almonds, cashews, pistachios, and pure cow ghee.',
      'mixed-dry-fruits-halwa',
      600, 1200, 100, 500, 'madugula-mixed-dry-fruits-halwa', 'mixed_dry_fruits', 'regular', 18, 12, 7,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-mixed-dry-fruits-halwa-500g.png'
    ),
    (
      'Madugula Mixed Dry Fruits Halwa - 750g',
      'Royal Madugula Halwa crafted with almonds, cashews, pistachios, and pure cow ghee.',
      'mixed-dry-fruits-halwa',
      900, 1800, 100, 750, 'madugula-mixed-dry-fruits-halwa', 'mixed_dry_fruits', 'regular', 20, 14, 8,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-mixed-dry-fruits-halwa-750g.png.png'
    ),
    (
      'Madugula Mixed Dry Fruits Halwa - 1kg',
      'Royal Madugula Halwa crafted with almonds, cashews, pistachios, and pure cow ghee.',
      'mixed-dry-fruits-halwa',
      1200, 2400, 100, 1000, 'madugula-mixed-dry-fruits-halwa', 'mixed_dry_fruits', 'regular', 22, 16, 9,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-mixed-dry-fruits-halwa-1kg.png.png'
    ),

    -- 5. MADUGULA ORGANIC BELLAM (JAGGERY) HALWA (4 weights)
    (
      'Madugula Organic Bellam Halwa - 250g',
      'Wholesome traditional Madugula Halwa sweetened naturally with chemical-free organic palm/cane bellam (jaggery).',
      'organic-bellam-halwa',
      300, 600, 100, 250, 'madugula-organic-bellam-halwa', 'organic_bellam', 'regular', 14, 10, 6,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-organic-bellam-halwa-250g.png.png'
    ),
    (
      'Madugula Organic Bellam Halwa - 500g',
      'Wholesome traditional Madugula Halwa sweetened naturally with chemical-free organic palm/cane bellam (jaggery).',
      'organic-bellam-halwa',
      600, 1200, 100, 500, 'madugula-organic-bellam-halwa', 'organic_bellam', 'regular', 18, 12, 7,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-organic-bellam-halwa-500g.png'
    ),
    (
      'Madugula Organic Bellam Halwa - 750g',
      'Wholesome traditional Madugula Halwa sweetened naturally with chemical-free organic palm/cane bellam (jaggery).',
      'organic-bellam-halwa',
      900, 1800, 100, 750, 'madugula-organic-bellam-halwa', 'organic_bellam', 'regular', 20, 14, 8,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-organic-bellam-halwa-750g.png.png'
    ),
    (
      'Madugula Organic Bellam Halwa - 1kg',
      'Wholesome traditional Madugula Halwa sweetened naturally with chemical-free organic palm/cane bellam (jaggery).',
      'organic-bellam-halwa',
      1200, 2400, 100, 1000, 'madugula-organic-bellam-halwa', 'organic_bellam', 'regular', 22, 16, 9,
      'https://fhsjvhiwrlxwufidfuba.supabase.co/storage/v1/object/public/products/madugula-organic-bellam-halwa-1kg.png'
    )
)
INSERT INTO public.products (
  name,
  description,
  category,
  price,
  sf_mrp,
  stock,
  sf_weight_grams,
  sf_variant_group,
  sf_halwa_type,
  sf_packaging,
  sf_length_cm,
  sf_breadth_cm,
  sf_height_cm,
  image_url,
  is_active,
  sf_accepting_orders,
  sf_out_of_stock,
  owner_id
)
SELECT
  c.name,
  c.description,
  c.category,
  c.price,
  c.sf_mrp,
  c.stock,
  c.sf_weight_grams,
  c.sf_variant_group,
  c.sf_halwa_type,
  c.sf_packaging,
  c.sf_length_cm,
  c.sf_breadth_cm,
  c.sf_height_cm,
  c.image_url,
  true,
  true,
  false,
  NULL
FROM canonical_catalog c
WHERE NOT EXISTS (
  SELECT 1
  FROM public.products p
  WHERE p.name = c.name
    AND p.deleted_at IS NULL
);

COMMIT;
