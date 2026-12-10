import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  INDIA_FOOD_HERITAGE_CATEGORIES,
  getCanonicalHeritageCategoryImage,
  mergeHeritageCategories,
  resolveHeritageCategoryImageUrl,
} from "../lib/india-heritage-categories.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("All 15 India Food Heritage categories have unique, existing, category-specific photographs", () => {
  assert.equal(INDIA_FOOD_HERITAGE_CATEGORIES.length, 15);

  const seenImages = new Set();
  const bannedForNonHalwa = new Set([
    "/madugula-halwa-original.png",
    "/swamy-madugula-halwa-premium.png",
    "/madugula-temple-pond-golden-hour.png",
    "/halwa-gift-boxes.webp",
  ]);

  for (const cat of INDIA_FOOD_HERITAGE_CATEGORIES) {
    assert.ok(cat.image_url && cat.image_url.startsWith("/"), `${cat.slug} must have local image path`);
    assert.equal(
      seenImages.has(cat.image_url),
      false,
      `Duplicate image URL detected for ${cat.slug}: ${cat.image_url}`
    );
    seenImages.add(cat.image_url);

    if (cat.slug === "madugula-halwa") {
      assert.equal(cat.image_url, "/madugula-halwa-original.png");
      assert.equal(cat.launch_status, "live");
    } else {
      assert.equal(
        bannedForNonHalwa.has(cat.image_url),
        false,
        `${cat.slug} must not reuse Halwa or temple placeholder image`
      );
      assert.match(cat.image_url, /^\/images\/heritage\/[a-z0-9-]+\.webp$/);
      assert.equal(cat.launch_status, "coming_soon");
    }

    const diskPath = path.join(root, "public", cat.image_url.replace(/^\/+/, ""));
    assert.equal(
      fs.existsSync(diskPath),
      true,
      `Image file missing on disk for ${cat.slug}: ${diskPath}`
    );
    const stat = fs.statSync(diskPath);
    assert.ok(stat.size > 10_000, `Image file unexpectedly small for ${cat.slug}: ${stat.size} bytes`);
  }
});

test("mergeHeritageCategories upgrades legacy Halwa placeholders while preserving custom Admin images", () => {
  const merged = mergeHeritageCategories(
    [
      {
        id: "cat-1",
        name: "Madugula Halwa",
        slug: "madugula-halwa",
        image_url: "/madugula-halwa-original.png",
        launch_status: "live",
        is_active: true,
        is_published: true,
        display_order: 1,
      },
      {
        id: "cat-6",
        name: "Andhra Pickles",
        slug: "andhra-pickles",
        image_url: "/madugula-halwa-original.png", // Old legacy DB placeholder
        launch_status: "coming_soon",
        is_active: true,
        is_published: false,
        display_order: 6,
      },
      {
        id: "cat-8",
        name: "Spices & Masalas",
        slug: "spices-and-masalas",
        image_url: "https://storage.example.com/admin-spices-custom.webp", // Custom Admin upload
        launch_status: "coming_soon",
        is_active: true,
        is_published: false,
        display_order: 8,
      },
      {
        id: "cat-custom",
        name: "Artisan Papadums",
        slug: "artisan-papadums",
        image_url: "", // Missing image on custom Admin category
        launch_status: "coming_soon",
        is_active: true,
        is_published: false,
        is_heritage_category: true,
        display_order: 99,
      },
    ],
    { includeHidden: false }
  );

  const halwa = merged.find((c) => c.slug === "madugula-halwa");
  const pickles = merged.find((c) => c.slug === "andhra-pickles");
  const spices = merged.find((c) => c.slug === "spices-and-masalas");
  const custom = merged.find((c) => c.slug === "artisan-papadums");

  assert.equal(halwa?.image_url, "/madugula-halwa-original.png");
  assert.equal(pickles?.image_url, "/images/heritage/andhra-pickles.webp");
  assert.equal(spices?.image_url, "https://storage.example.com/admin-spices-custom.webp");
  // Extra custom category with no image NEVER falls back to Halwa image
  assert.equal(custom?.image_url, "");
  assert.notEqual(
    resolveHeritageCategoryImageUrl("custom-category", "/madugula-halwa-original.png"),
    "/madugula-halwa-original.png"
  );
  assert.equal(
    getCanonicalHeritageCategoryImage("traditional-podi"),
    "/images/heritage/traditional-podi.webp"
  );
});

test("IndiaFoodHeritageSection never falls back to Halwa or temple images", () => {
  const componentSource = fs.readFileSync(
    path.join(root, "components/home/IndiaFoodHeritageSection.tsx"),
    "utf8"
  );
  assert.doesNotMatch(componentSource, /madugula-halwa-original\.png/);
  assert.doesNotMatch(componentSource, /madugula-temple-pond-golden-hour\.png/);
  assert.match(componentSource, /loading="lazy"/);
  assert.match(componentSource, /referrerPolicy="no-referrer"/);
  assert.match(componentSource, /getCanonicalHeritageCategoryImage/);
});

test("IndiaFoodCategories uses all 15 dedicated photographs with zero emoji icons", () => {
  const source = fs.readFileSync(
    path.join(root, "components/home/IndiaFoodCategories.tsx"),
    "utf8"
  );
  assert.doesNotMatch(source, /emoji\s*:/);
  assert.doesNotMatch(source, /🍮|🍬|🥨|🥜|🫘|🫙|🥭|🌶️|🌾|🍯|🍚|🥠|🥣|🌿|🎁|🔒/);

  for (const cat of INDIA_FOOD_HERITAGE_CATEGORIES) {
    const occurrences = source.split(cat.image_url).length - 1;
    assert.equal(
      occurrences,
      1,
      `Expected ${cat.image_url} exactly once in IndiaFoodCategories.tsx, found ${occurrences}`
    );
  }
});
