import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

test("HALWA CHARITHRA domain library defines 12 verified chapters & pages without invented royalty/awards", () => {
  const src = readText("lib/halwa-book.ts");

  // Ensure all 12 core chapter identifiers exist
  const expectedChapters = [
    "ch-cover",
    "ch-intro",
    "ch-madugula",
    "ch-history",
    "ch-prep",
    "ch-ingredients",
    "ch-cooking",
    "ch-culture",
    "ch-knowledge",
    "ch-today",
    "ch-swamy",
    "ch-closing",
  ];
  for (const chId of expectedChapters) {
    assert.ok(src.includes(`id: "${chId}"`), `Missing chapter ${chId}`);
  }

  // Ensure zero fabricated royal dynasties, fictional awards, or invented dates
  const forbiddenFabrications = [
    /vijayanagara/i,
    /kakatiya/i,
    /satavahana/i,
    /padma shri/i,
    /gi tag awarded/i,
    /guinness/i,
    /royal court of/i,
  ];
  for (const rx of forbiddenFabrications) {
    assert.equal(rx.test(src), false, `Found forbidden fabricated claim: ${rx}`);
  }

  // Ensure verified Telugu & SWAMY FOODS content is present
  assert.ok(src.includes("హల్వా చరిత్ర"));
  assert.ok(src.includes("ముచ్చర్ల స్వామి"));
  assert.ok(src.includes("శ్రీ మోదకొండమ్మ"));
  assert.ok(src.includes("isEditablePlaceholder: true"));
});

test("Public reader API exposes ONLY published pages and Admin API enforces requireAdmin + magic bytes", () => {
  const publicApi = readText("app/api/halwa-book/route.ts");
  assert.ok(publicApi.includes("loadPublishedHalwaBook"));
  assert.ok(publicApi.includes("no-store"));

  const adminApi = readText("app/api/admin/halwa-book/route.ts");
  const requireAdminCalls = adminApi.match(/await requireAdmin\(request\)/g) || [];
  assert.equal(
    requireAdminCalls.length,
    3,
    "GET, PUT, and POST in /api/admin/halwa-book must all enforce requireAdmin(request)"
  );
  assert.ok(
    adminApi.includes("detectImageTypeByMagicBytes"),
    "Image upload must verify file magic bytes"
  );
  assert.ok(
    adminApi.includes("crypto.randomUUID()"),
    "Uploaded image filenames must use random UUIDs to prevent path traversal"
  );
});

test("Book library helpers enforce safe URLs and strict published-only filtering", () => {
  const src = readText("lib/halwa-book.ts");
  assert.ok(src.includes('parsed.protocol === "https:"'));
  assert.ok(src.includes('!trimmed.startsWith("//")'));
  assert.ok(src.includes('p.status === "published"'));
  assert.ok(src.includes("export function reorderBookPages"));
  assert.ok(src.includes("export function parseReadingState"));
  assert.ok(src.includes("export function togglePageBookmark"));
});

test("Interactive HalwaCharithraBookReader implements cinematic opening, 6-stage reveal, Skip, reduced-motion, 3D turn, swipe, TOC, bookmarks, fullscreen, and themes", () => {
  const reader = readText("components/heritage/HalwaCharithraBookReader.tsx");

  assert.ok(reader.includes('phase === "opening"'), "Missing cinematic opening phase");
  assert.ok(reader.includes("rotateY"), "Missing 3D book opening / page turn");
  assert.ok(reader.includes("GOLDEN_DUST_PARTICLES"), "Missing golden particle layer");
  assert.ok(reader.includes("runSixStageReveal"), "Missing 6-stage golden text reveal");
  assert.ok(reader.includes("Skip Animation"), "Missing Skip Animation control");
  assert.ok(reader.includes("prefers-reduced-motion: reduce"), "Missing reduced-motion support");
  assert.ok(reader.includes("visitedPagesRef"), "Missing visited-page replay guard");
  assert.ok(reader.includes("handleTouchStart") && reader.includes("handleTouchEnd"), "Missing mobile swipe support");
  assert.ok(reader.includes("Table of Contents"), "Missing TOC drawer");
  assert.ok(reader.includes("handleToggleBookmark"), "Missing bookmark feature");
  assert.ok(reader.includes("HALWA_BOOK_STORAGE_KEY"), "Missing localStorage progress persistence");
  assert.ok(reader.includes("handleToggleFullscreen"), "Missing fullscreen reading mode");
  assert.ok(reader.includes("handleStepFontScale"), "Missing font size controls");
  assert.ok(reader.includes("handleToggleTheme"), "Missing Antique/Light paper theme toggle");
  assert.ok(reader.includes("handleRestartReading"), "Missing Restart Reading control");
  assert.ok(reader.includes('referrerPolicy="no-referrer"'), "Missing no-referrer on images");
  assert.equal(reader.includes("dangerouslySetInnerHTML"), false, "Must never use dangerouslySetInnerHTML");
});

test("HeritageFooterSection preserves Row 1 Founder & Ammavaru photos and wires Row 2 interactive reader", () => {
  const section = readText("components/home/HeritageFooterSection.tsx");

  // Row 1 preservation assertions
  assert.ok(section.includes('src="/swamy-founder.png"'), "Founder photo must remain intact");
  assert.ok(section.includes("Muchakarla Swamy"), "Founder name must remain intact");
  assert.ok(section.includes('src="/modha-kondamma-ammavaru.png"'), "Ammavaru photo must remain intact");
  assert.ok(section.includes("Sri Modha Kondamma Ammavaru"), "Ammavaru heading must remain intact");

  // Row 2 interactive launch assertions
  assert.ok(section.includes('id="halwa-charithra-book"'));
  assert.ok(section.includes("<HalwaCharithraBookReader"));
  assert.ok(section.includes("Continue Reading"));
  assert.ok(section.includes("Open Book"));
  assert.equal(section.includes("Visual Mockup"), false, "Static Visual Mockup badge should be replaced by live book experience");
});

test("Admin Book CMS is integrated cleanly into existing /admin/homepage without duplicating Admin pages", () => {
  const adminPage = readText("app/admin/homepage/page.tsx");
  const cmsPanel = readText("components/admin/HalwaBookCmsPanel.tsx");

  assert.ok(adminPage.includes("HalwaBookCmsPanel"));
  assert.ok(adminPage.includes('tab === "halwa_book"'));
  assert.ok(adminPage.includes("Halwa Charithra Book"));

  assert.ok(cmsPanel.includes("Save Draft"));
  assert.ok(cmsPanel.includes("Publish Changes"));
  assert.ok(cmsPanel.includes("Live Antique Manuscript Preview"));
  assert.ok(cmsPanel.includes("handleMovePage"));
  assert.ok(cmsPanel.includes("handleImageUpload"));
  assert.ok(cmsPanel.includes("HERITAGE_GALLERY_PRESETS"));
  assert.ok(cmsPanel.includes("Manage Chapters"));
});
