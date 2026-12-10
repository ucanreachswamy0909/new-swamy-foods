import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

function readFile(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

test("Partner Login Redesign #1: All 8 required login controls & destinations are preserved", () => {
  const page = readFile("app/partner-login/page.tsx");

  // 1. Business Email
  assert.match(page, /type="email"/);
  assert.match(page, /dict\.auth\.businessEmailLabel/);
  // 2. Password & 3. Show / Hide Password
  assert.match(page, /showPassword \? "text" : "password"/);
  assert.match(page, /dict\.auth\.showPassword/);
  assert.match(page, /dict\.auth\.hidePassword/);
  // 4. Forgot Password
  assert.match(page, /href="\/forgot-password"/);
  assert.match(page, /dict\.auth\.forgotPassword/);
  // 5. Login as Business Partner
  assert.match(page, /type="submit"/);
  assert.match(page, /dict\.auth\.partnerLogin/);
  // 6. Continue with Google
  assert.match(page, /googleLogin/);
  assert.match(page, /dict\.auth\.continueWithGoogle/);
  // 7. Apply for Partner Account
  assert.match(page, /href="\/partner-register"/);
  assert.match(page, /dict\.partner\.partnerRegistrationLink/);
  // 8. Retail Customer Login
  assert.match(page, /href="\/login"/);
  assert.match(page, /dict\.auth\.backToRetailLogin/);
});

test("Partner Login Redesign #2: Supabase Auth, Google OAuth, and role-based redirects remain 100% intact", () => {
  const page = readFile("app/partner-login/page.tsx");

  assert.match(page, /supabase\.auth\.signInWithPassword/);
  assert.match(page, /supabase\.auth\.signInWithOAuth/);
  assert.match(page, /provider:\s*"google"/);
  assert.match(page, /refreshAuth\(\)/);
  assert.match(page, /sanitizeRedirectPath/);
  assert.match(page, /sanitizeOAuthNextParam/);
  assert.match(page, /synced\.role === "business_partner"/);
  assert.match(page, /synced\.role === "admin"/);
  assert.match(page, /dict\.errors\.partnerAccessDenied/);
  assert.doesNotMatch(page, /signOut\(/);
});

test("Partner Login Redesign #3: Required English & Telugu branding and honest partner attraction copy are present", () => {
  const page = readFile("app/partner-login/page.tsx");

  assert.match(page, /SWAMY FOODS/);
  assert.match(page, /MADUGULA HALWA/);
  assert.match(page, /BUSINESS PARTNER LOGIN/);
  assert.match(page, /Business Partner Login/);
  assert.match(page, /మీ Business Account ద్వారా మీ Products అమ్మండి/);
  assert.match(page, /Grow Your Business with SWAMY FOODS/);
  assert.match(
    page,
    /మీ ఉత్పత్తులను మరింత మంది కస్టమర్లకు పరిచయం చేయండి\. SWAMY FOODSతో మీ వ్యాపారాన్ని అభివృద్ధి చేసుకోండి\./
  );
  assert.match(page, /Sell More\. Grow Together\./);
  assert.match(page, /\/swamy-foods-logo\.png/);
});

test("Partner Login Redesign #4: All 5 optimized WebP food showcase assets exist locally under 150KB", () => {
  const requiredAssets = [
    "public/images/partner-login/madugula-halwa-cubes.webp",
    "public/images/partner-login/kaju-katli-laddu-platter.webp",
    "public/images/partner-login/royal-dry-fruits-bowl.webp",
    "public/images/partner-login/andhra-murukku-mixture.webp",
    "public/images/partner-login/festive-sweets-gift-box.webp",
  ];

  for (const assetPath of requiredAssets) {
    const abs = path.join(ROOT, assetPath);
    assert.equal(fs.existsSync(abs), true, `Missing asset: ${assetPath}`);
    const stat = fs.statSync(abs);
    assert.ok(stat.size > 5_000, `Asset unexpectedly empty: ${assetPath}`);
    assert.ok(stat.size < 150_000, `Asset should be optimized (<150KB): ${assetPath}`);
  }
});

test("Partner Login Redesign #5: 5-layer GPU CSS animations, pointer-events-none, and prefers-reduced-motion are implemented", () => {
  const css = readFile("app/globals.css");
  const canvas = readFile("components/partner/PartnerFoodShowcaseCanvas.tsx");

  assert.match(css, /@keyframes sf-food-fall-lane/);
  assert.match(css, /@keyframes sf-food-rise-lane/);
  assert.match(css, /@keyframes sf-food-float-sway/);
  assert.match(css, /@keyframes sf-food-spin-cw/);
  assert.match(css, /@keyframes sf-food-spin-ccw/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.sf-partner-food-static-anchor/);

  assert.match(canvas, /pointer-events-none/);
  assert.match(canvas, /aria-hidden="true"/);
  assert.match(canvas, /block md:hidden/);
  assert.match(canvas, /hidden md:block/);
  assert.match(canvas, /referrerPolicy="no-referrer"/);
});

test("Partner Login Redesign #6: Login Card is centered, elevated above background (z-30), and never hidden with opacity:0", () => {
  const page = readFile("app/partner-login/page.tsx");
  const css = readFile("app/globals.css");

  assert.match(page, /data-testid="partner-login-card"/);
  assert.match(page, /z-30/);
  assert.match(page, /sf-partner-card-enter/);
  assert.doesNotMatch(page, /opacity:\s*0/);
  assert.match(css, /\.sf-partner-card-enter\s*\{\s*opacity:\s*1;/);
});

test("Partner Login Redesign #7: Viewport fit & mobile 390x844 / 360x800 responsive scrolling without clipping", () => {
  const page = readFile("app/partner-login/page.tsx");

  // Natural dynamic viewport height allowing vertical scroll on small screens (never hard-clipped h-screen overflow-hidden)
  assert.match(page, /min-h-\[100dvh\]/);
  assert.match(page, /overflow-x-clip/);
  assert.doesNotMatch(page, /(?<![-\w])h-screen\b/);
  assert.doesNotMatch(page, /(?<![-\w])max-h-screen\b/);

  // Compact responsive card sizing & small-screen min-w-0 safety for 360x800 and 390x844
  assert.match(page, /max-w-\[440px\]/);
  assert.match(page, /min-w-0/);
  assert.match(page, /h-11 w-full min-w-0/);
});

test("Partner Login Redesign #8: Food images animate continuously upward and downward at distinct smooth speeds behind the card", () => {
  const canvas = readFile("components/partner/PartnerFoodShowcaseCanvas.tsx");
  const css = readFile("app/globals.css");

  // Canvas stays strictly behind login card and never intercepts pointer input
  assert.match(canvas, /pointer-events-none fixed inset-0 z-0 overflow-hidden/);

  // Both upward (rise) and downward (fall) directions exist across mobile & desktop
  const fallDurations = [...canvas.matchAll(/motion:\s*"fall"[\s\S]*?durationSec:\s*(\d+)/g)].map(
    (m) => Number(m[1])
  );
  const riseDurations = [...canvas.matchAll(/motion:\s*"rise"[\s\S]*?durationSec:\s*(\d+)/g)].map(
    (m) => Number(m[1])
  );

  assert.ok(fallDurations.length >= 4, "Expected at least 4 downward-animated food items");
  assert.ok(riseDurations.length >= 4, "Expected at least 4 upward-animated food items");
  assert.ok(
    new Set(fallDurations).size >= 3,
    `Expected distinct downward animation speeds, got: ${fallDurations.join(", ")}`
  );
  assert.ok(
    new Set(riseDurations).size >= 3,
    `Expected distinct upward animation speeds, got: ${riseDurations.join(", ")}`
  );

  // Keyframes travel continuously across the full vertical viewport in opposite directions
  assert.match(css, /@keyframes sf-food-fall-lane[\s\S]*?-16vh[\s\S]*?106vh/);
  assert.match(css, /@keyframes sf-food-rise-lane[\s\S]*?106vh[\s\S]*?-16vh/);
  assert.match(css, /\.sf-food-fall[\s\S]*?infinite/);
  assert.match(css, /\.sf-food-rise[\s\S]*?infinite/);
});

test("Partner Login Redesign #9: Email/password, Google OAuth, Forgot Password, and Partner Registration flows remain wired intact", async () => {
  const { sanitizeOAuthNextParam, sanitizeRedirectPath } = await import(
    "../lib/auth-helpers.ts"
  );
  const forgotPage = readFile("app/forgot-password/page.tsx");
  const registerPage = readFile("app/partner-register/page.tsx");
  const callbackPage = readFile("app/auth/callback/page.tsx");

  // 1. Partner redirect sanitization after email/password login
  assert.equal(
    sanitizeRedirectPath("/partner", "business_partner", true, "/partner"),
    "/partner"
  );
  assert.equal(
    sanitizeRedirectPath("https://evil.example", "business_partner", true, "/partner"),
    "/partner"
  );

  // 2. Google OAuth callback & next parameter sanitization
  assert.equal(sanitizeOAuthNextParam("/partner"), "/partner");
  assert.equal(sanitizeOAuthNextParam("//evil.example"), null);
  assert.match(callbackPage, /exchangeCodeForSession/);
  assert.match(callbackPage, /refreshAuth\(\)/);

  // 3. Forgot Password flow wired to Supabase resetPasswordForEmail
  assert.match(forgotPage, /supabase\.auth\.resetPasswordForEmail/);
  assert.match(forgotPage, /\/reset-password/);
  assert.match(forgotPage, /href="\/partner-login"/);

  // 4. Partner Registration flow wired to Supabase signUp + Bearer-authenticated /api/partner/register
  assert.match(registerPage, /supabase\.auth\.signUp/);
  assert.match(registerPage, /\/api\/partner\/register/);
  assert.match(registerPage, /Authorization:\s*`Bearer \$\{accessToken\}`/);
  assert.match(registerPage, /href="\/partner-login"/);
});

