import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      const candidates = [
        path.join(root, rel),
        path.join(root, `${rel}.ts`),
        path.join(root, `${rel}.tsx`),
        path.join(root, `${rel}.mjs`),
        path.join(root, `${rel}.js`),
        path.join(root, rel, "index.ts"),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            url: pathToFileURL(candidate).href,
            shortCircuit: true,
          };
        }
      }
    }
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }
    return nextResolve(specifier, context);
  },
});

const MOCK_SUPABASE_ORIGIN = "https://mock-ultimate-admin-supabase.test";
process.env.NEXT_PUBLIC_SUPABASE_URL = MOCK_SUPABASE_ORIGIN;
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-isolated-service-role-key";

const MOCK_USERS_BY_TOKEN = new Map([
  [
    "mock-customer-token",
    {
      user: {
        id: "10000000-0000-4000-8000-000000000001",
        email: "customer@mock.invalid",
      },
      profile: {
        user_id: "10000000-0000-4000-8000-000000000001",
        role: "retail",
        is_active: true,
        full_name: "Mock Customer",
      },
    },
  ],
  [
    "mock-partner-a-token",
    {
      user: {
        id: "10000000-0000-4000-8000-000000000002",
        email: "partner.a@mock.invalid",
      },
      profile: {
        user_id: "10000000-0000-4000-8000-000000000002",
        role: "business_partner",
        is_active: false,
        full_name: "Partner A",
      },
    },
  ],
  [
    "mock-partner-b-token",
    {
      user: {
        id: "10000000-0000-4000-8000-000000000003",
        email: "partner.b@mock.invalid",
      },
      profile: {
        user_id: "10000000-0000-4000-8000-000000000003",
        role: "business_partner",
        is_active: true,
        full_name: "Partner B",
      },
    },
  ],
  [
    "mock-admin-token",
    {
      user: {
        id: "10000000-0000-4000-8000-000000000009",
        email: "admin@mock.invalid",
      },
      profile: {
        user_id: "10000000-0000-4000-8000-000000000009",
        role: "admin",
        is_active: true,
        full_name: "Super Admin",
      },
    },
  ],
]);

const MOCK_PROFILES_BY_ID = new Map(
  Array.from(MOCK_USERS_BY_TOKEN.values()).map((entry) => [
    entry.profile.user_id,
    entry.profile,
  ])
);

const MOCK_DOCS = [
  {
    id: "doc-partner-a-1",
    partner_user_id: "10000000-0000-4000-8000-000000000002",
    partner_id: "partner-row-a",
    document_type: "aadhaar_card",
    is_mandatory: true,
    storage_bucket: "sf-partner-kyc-private",
    storage_path: "partner-kyc/10000000-0000-4000-8000-000000000002/aadhaar_card/sample.pdf",
    original_filename: "masked-aadhaar.pdf",
    mime_type: "application/pdf",
    file_size_bytes: 2048,
    verification_status: "uploaded",
    created_at: "2026-11-25T10:00:00.000Z",
    updated_at: "2026-11-25T10:00:00.000Z",
  },
];

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function getHeader(headers, name) {
  if (!headers) return "";
  if (headers instanceof Headers) return headers.get(name) || "";
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
    return found ? String(found[1]) : "";
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name.toLowerCase()) return String(v);
  }
  return "";
}

const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, init = {}) => {
  const urlStr =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;

  if (!urlStr.startsWith(MOCK_SUPABASE_ORIGIN)) {
    throw new Error(`Blocked unexpected external request in isolated test: ${urlStr}`);
  }

  const url = new URL(urlStr);
  const method = String(
    init.method || (typeof input === "object" && "method" in input ? input.method : "GET")
  ).toUpperCase();
  const headers =
    init.headers || (typeof input === "object" && "headers" in input ? input.headers : undefined);
  const accept = getHeader(headers, "accept");

  if (url.pathname === "/auth/v1/user" && method === "GET") {
    const authHeader = getHeader(headers, "authorization");
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const entry = MOCK_USERS_BY_TOKEN.get(token);
    if (!entry) {
      return jsonResponse({ code: 401, msg: "invalid JWT" }, 401);
    }
    return jsonResponse(entry.user, 200);
  }

  if (url.pathname === "/rest/v1/sf_profiles" && method === "GET") {
    const userIdFilter = url.searchParams.get("user_id") || "";
    const userId = userIdFilter.startsWith("eq.") ? userIdFilter.slice(3) : "";
    const profile = MOCK_PROFILES_BY_ID.get(userId) || null;
    if (accept.includes("application/vnd.pgrst.object+json")) {
      return profile ? jsonResponse(profile, 200) : jsonResponse(null, 200);
    }
    return jsonResponse(profile ? [profile] : [], 200);
  }

  if (url.pathname === "/rest/v1/sf_partner_documents" && method === "GET") {
    const idFilter = url.searchParams.get("id") || "";
    const uidFilter = url.searchParams.get("partner_user_id") || "";
    let rows = [...MOCK_DOCS];
    if (idFilter.startsWith("eq.")) {
      rows = rows.filter((d) => d.id === idFilter.slice(3));
    }
    if (uidFilter.startsWith("eq.")) {
      rows = rows.filter((d) => d.partner_user_id === uidFilter.slice(3));
    }
    if (accept.includes("application/vnd.pgrst.object+json")) {
      return jsonResponse(rows[0] ?? null, 200);
    }
    return jsonResponse(rows, 200);
  }

  if (url.pathname.startsWith("/rest/v1/")) {
    if (method === "GET") {
      if (accept.includes("application/vnd.pgrst.object+json")) {
        return jsonResponse(null, 200);
      }
      return jsonResponse([], 200);
    }
    return jsonResponse([], 201);
  }

  return jsonResponse({ message: `Unhandled mock path: ${method} ${url.pathname}` }, 404);
};

const {
  PARTNER_KYC_BUCKET,
  PARTNER_KYC_MAX_BYTES,
  PARTNER_DOCUMENT_DEFINITIONS,
  MANDATORY_PARTNER_DOCUMENT_TYPES,
  OPTIONAL_PARTNER_DOCUMENT_TYPES,
  validateKycFileBuffer,
  buildSafeKycStoragePath,
  maskSensitiveId,
  sanitizeAuditDetails,
  evaluatePartnerApprovalDecision,
} = await import("../lib/partner-kyc.ts");

const adminNotificationsRoute = await import("../app/api/admin/notifications/route.ts");
const adminAuditRoute = await import("../app/api/admin/audit/route.ts");
const adminPartnerDocsRoute = await import("../app/api/admin/partners/documents/route.ts");
const adminPartnerActivityRoute = await import("../app/api/admin/partners/activity/route.ts");
const partnerDocsRoute = await import("../app/api/partner/documents/route.ts");
const partnerNotificationsRoute = await import("../app/api/partner/notifications/route.ts");

test.after(() => {
  globalThis.fetch = originalFetch;
});

function readWorkspace(relPath) {
  return fs.readFileSync(path.join(root, relPath), "utf8");
}

test("1. KYC document definitions enforce mandatory Aadhaar/PAN/Shop Licence and optional FSSAI/GST", () => {
  assert.equal(PARTNER_KYC_BUCKET, "sf-partner-kyc-private");
  assert.equal(PARTNER_KYC_MAX_BYTES, 5 * 1024 * 1024);
  assert.equal(PARTNER_DOCUMENT_DEFINITIONS.length, 5);
  assert.deepEqual([...MANDATORY_PARTNER_DOCUMENT_TYPES], [
    "aadhaar_card",
    "pan_card",
    "shop_licence",
  ]);
  assert.deepEqual([...OPTIONAL_PARTNER_DOCUMENT_TYPES], [
    "fssai_licence",
    "gst_certificate",
  ]);
});

test("2. validateKycFileBuffer accepts genuine PDF/JPEG/PNG and rejects spoofed/empty/oversized files", () => {
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const svgSpoof = new TextEncoder().encode("<svg onload=alert(1)></svg>");

  const pdfOk = validateKycFileBuffer({
    buffer: pdfBytes,
    declaredMimeType: "application/pdf",
    fileName: "aadhaar.pdf",
  });
  assert.equal(pdfOk.ok, true);
  if (pdfOk.ok) assert.equal(pdfOk.extension, "pdf");

  const jpgOk = validateKycFileBuffer({
    buffer: jpgBytes,
    declaredMimeType: "image/jpeg",
    fileName: "pan.jpg",
  });
  assert.equal(jpgOk.ok, true);
  if (jpgOk.ok) assert.equal(jpgOk.extension, "jpg");

  const pngOk = validateKycFileBuffer({
    buffer: pngBytes,
    declaredMimeType: "image/png",
    fileName: "licence.png",
  });
  assert.equal(pngOk.ok, true);
  if (pngOk.ok) assert.equal(pngOk.extension, "png");

  // Spoofed SVG pretending to be PDF must be rejected by magic-byte check
  const spoofRes = validateKycFileBuffer({
    buffer: svgSpoof,
    declaredMimeType: "application/pdf",
    fileName: "evil.pdf",
  });
  assert.equal(spoofRes.ok, false);

  // Empty buffer rejected
  const emptyRes = validateKycFileBuffer({
    buffer: new Uint8Array(0),
    declaredMimeType: "application/pdf",
    fileName: "empty.pdf",
  });
  assert.equal(emptyRes.ok, false);

  // Oversized buffer (> 5 MB) rejected
  const oversized = new Uint8Array(PARTNER_KYC_MAX_BYTES + 16);
  oversized.set(pdfBytes, 0);
  const bigRes = validateKycFileBuffer({
    buffer: oversized,
    declaredMimeType: "application/pdf",
    fileName: "huge.pdf",
  });
  assert.equal(bigRes.ok, false);
});

test("3. buildSafeKycStoragePath prevents path traversal and scopes uploads by partner UUID", () => {
  const safePath = buildSafeKycStoragePath({
    partnerUserId: "../../admin/../user_123",
    documentType: "aadhaar_card",
    extension: "pdf",
  });
  assert.equal(safePath.includes(".."), false);
  assert.match(safePath, /^partner-kyc\/adminuser_123\/aadhaar_card\/[a-f0-9-]+\.pdf$/);
});

test("4. maskSensitiveId and sanitizeAuditDetails redact secrets, tokens, passwords, and raw 12-digit Aadhaar numbers", () => {
  assert.equal(maskSensitiveId("2345 6789 0123", "aadhaar"), "XXXX-XXXX-0123");
  assert.equal(maskSensitiveId("ABCDE1234F", "pan"), "ABXXXXXX4F");

  const sanitized = sanitizeAuditDetails({
    password: "super-secret-password",
    access_token: "eyJhbGciOiJIUzI1NiJ9.secret",
    authorization: "Bearer secret.jwt.token",
    aadhaar_number: "987654321098",
    note: "Applicant sent Aadhaar 9876 5432 1098 with Bearer abc.def.ghi",
    nested: {
      api_key: "live_key_123",
      comment: "ID 1234-5678-9012 checked",
    },
  });

  assert.equal(sanitized.password, "[REDACTED]");
  assert.equal(sanitized.access_token, "[REDACTED]");
  assert.equal(sanitized.authorization, "[REDACTED]");
  assert.equal(sanitized.aadhaar_number, "[REDACTED]");
  assert.equal(String(sanitized.note).includes("9876 5432 1098"), false);
  assert.equal(String(sanitized.note).includes("XXXX-XXXX-1098"), true);
  assert.equal(String(sanitized.note).includes("abc.def.ghi"), false);
  assert.equal(String(sanitized.note).includes("Bearer [REDACTED]"), true);
  assert.equal(sanitized.nested.api_key, "[REDACTED]");
  assert.equal(sanitized.nested.comment, "ID XXXX-XXXX-9012 checked");
});

test("5. evaluatePartnerApprovalDecision enforces Manual vs Auto Approval safely without auto-enabling live sales or settlements", () => {
  // Manual mode with all 3 docs -> ALWAYS pending_approval
  const manualFull = evaluatePartnerApprovalDecision({
    autoApprovalEnabled: false,
    uploadedDocumentTypes: ["aadhaar_card", "pan_card", "shop_licence"],
    kycConsentAccepted: true,
  });
  assert.equal(manualFull.status, "pending_approval");
  assert.equal(manualFull.approvalMethod, "manual");
  assert.equal(manualFull.allowLogin, false);
  assert.equal(manualFull.allowDocumentSubmission, true);
  assert.equal(manualFull.allowProductSubmission, false);
  assert.equal(manualFull.allowProductSales, false);
  assert.equal(manualFull.allowSettlements, false);

  // Auto mode with missing mandatory doc -> held in pending_approval
  const autoIncomplete = evaluatePartnerApprovalDecision({
    autoApprovalEnabled: true,
    uploadedDocumentTypes: ["aadhaar_card", "pan_card"],
    kycConsentAccepted: true,
  });
  assert.equal(autoIncomplete.status, "pending_approval");
  assert.deepEqual(autoIncomplete.missingMandatoryDocs, ["shop_licence"]);
  assert.equal(autoIncomplete.allowLogin, false);

  // Auto mode without consent -> held in pending_approval
  const autoNoConsent = evaluatePartnerApprovalDecision({
    autoApprovalEnabled: true,
    uploadedDocumentTypes: ["aadhaar_card", "pan_card", "shop_licence"],
    kycConsentAccepted: false,
  });
  assert.equal(autoNoConsent.status, "pending_approval");
  assert.equal(autoNoConsent.allowLogin, false);

  // Auto mode with all 3 mandatory docs + consent (NO FSSAI/GST needed) -> onboarding approved, live sales & settlements strictly OFF
  const autoReady = evaluatePartnerApprovalDecision({
    autoApprovalEnabled: true,
    uploadedDocumentTypes: ["aadhaar_card", "pan_card", "shop_licence"],
    kycConsentAccepted: true,
  });
  assert.equal(autoReady.status, "approved");
  assert.equal(autoReady.approvalMethod, "auto");
  assert.equal(autoReady.allowLogin, true);
  assert.equal(autoReady.allowDocumentSubmission, true);
  assert.equal(autoReady.allowProductSubmission, true);
  assert.equal(autoReady.allowProductSales, false);
  assert.equal(autoReady.allowSettlements, false);
});

test("6. New Admin API routes strictly reject unauthenticated (401) and non-admin (403) callers", async () => {
  const routes = [
    { name: "admin/notifications GET", fn: () => adminNotificationsRoute.GET(new Request("http://localhost:3000/api/admin/notifications")) },
    { name: "admin/notifications PATCH", fn: () => adminNotificationsRoute.PATCH(new Request("http://localhost:3000/api/admin/notifications", { method: "PATCH", body: JSON.stringify({ mark_all_read: true }) })) },
    { name: "admin/audit GET", fn: () => adminAuditRoute.GET(new Request("http://localhost:3000/api/admin/audit")) },
    { name: "admin/partners/documents GET", fn: () => adminPartnerDocsRoute.GET(new Request("http://localhost:3000/api/admin/partners/documents?partner_user_id=10000000-0000-4000-8000-000000000002")) },
    { name: "admin/partners/documents PATCH", fn: () => adminPartnerDocsRoute.PATCH(new Request("http://localhost:3000/api/admin/partners/documents", { method: "PATCH", body: JSON.stringify({ document_id: "doc-1", verification_status: "verified" }) })) },
    { name: "admin/partners/activity GET", fn: () => adminPartnerActivityRoute.GET(new Request("http://localhost:3000/api/admin/partners/activity")) },
  ];

  for (const r of routes) {
    const res = await r.fn();
    assert.equal(res.status, 401, `${r.name} must return 401 without token`);
  }

  for (const token of ["mock-customer-token", "mock-partner-a-token"]) {
    const headers = { Authorization: `Bearer ${token}` };
    const r1 = await adminNotificationsRoute.GET(new Request("http://localhost:3000/api/admin/notifications", { headers }));
    assert.equal(r1.status, 403);
    const r2 = await adminAuditRoute.GET(new Request("http://localhost:3000/api/admin/audit", { headers }));
    assert.equal(r2.status, 403);
    const r3 = await adminPartnerDocsRoute.GET(new Request("http://localhost:3000/api/admin/partners/documents?partner_user_id=10000000-0000-4000-8000-000000000002", { headers }));
    assert.equal(r3.status, 403);
    const r4 = await adminPartnerActivityRoute.GET(new Request("http://localhost:3000/api/admin/partners/activity", { headers }));
    assert.equal(r4.status, 403);
  }
});

test("7. Partner KYC Documents API rejects unauthenticated access (401) and blocks cross-partner document preview (403)", async () => {
  const unauthRes = await partnerDocsRoute.GET(
    new Request("http://localhost:3000/api/partner/documents")
  );
  assert.equal(unauthRes.status, 401);

  const unauthNotifRes = await partnerNotificationsRoute.GET(
    new Request("http://localhost:3000/api/partner/notifications")
  );
  assert.equal(unauthNotifRes.status, 401);

  // Partner B trying to preview Partner A's Aadhaar document MUST receive HTTP 403
  const crossPartnerRes = await partnerDocsRoute.GET(
    new Request("http://localhost:3000/api/partner/documents?document_id=doc-partner-a-1", {
      headers: { Authorization: "Bearer mock-partner-b-token" },
    })
  );
  assert.equal(crossPartnerRes.status, 403);
});

test("8. Security & architecture invariants hold across KYC storage, migration, Admin Partners API, and UI", () => {
  const kycLib = readWorkspace("lib/partner-kyc.ts");
  assert.equal(kycLib.includes("getPublicUrl"), false, "KYC lib must never generate public URLs");
  assert.equal(kycLib.includes("public: false"), true, "KYC bucket must be strictly private");

  const partnerDocsApi = readWorkspace("app/api/partner/documents/route.ts");
  assert.equal(partnerDocsApi.includes("getPublicUrl"), false);
  assert.equal(partnerDocsApi.includes("getVerifiedUser"), true);

  const adminPartnerDocsApi = readWorkspace("app/api/admin/partners/documents/route.ts");
  assert.equal(adminPartnerDocsApi.includes("getPublicUrl"), false);
  assert.equal(adminPartnerDocsApi.includes("requireAdmin"), true);

  const adminPartnersApi = readWorkspace("app/api/admin/partners/route.ts");
  assert.equal(adminPartnersApi.includes("requireAdmin"), true);
  assert.equal(adminPartnersApi.includes("auth.admin.listUsers"), true, "Must recover unfinalized partner signups");
  assert.equal(adminPartnersApi.includes("correction_required"), true);
  assert.equal(adminPartnersApi.includes("allow_document_submission"), true);
  // Ensure old broken sf_audit_events schema columns are NOT inserted directly on sf_audit_events
  assert.equal(
    /from\("sf_audit_events"\)\.insert\(\{[^}]*actor_email/s.test(adminPartnersApi),
    false,
    "sf_audit_events insert must use real schema (user_id, event_type, route, details)"
  );

  const migrationSql = readWorkspace(
    "database/migrations/20261129_ultimate_admin_kyc_audit_notifications.sql"
  );
  const executableSql = migrationSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  assert.equal(/\bDROP\s+TABLE\b/i.test(executableSql), false, "Migration must be additive with zero DROP TABLE");
  assert.equal(/\bTRUNCATE\b/i.test(executableSql), false, "Migration must never TRUNCATE");
  assert.equal(migrationSql.includes("sf-partner-kyc-private"), true);
  assert.equal(migrationSql.includes("sf_partner_documents"), true);
  assert.equal(migrationSql.includes("sf_partner_activity_logs"), true);
  assert.equal(migrationSql.includes("sf_admin_notifications"), true);
  assert.equal(migrationSql.includes("sf_partner_notifications"), true);
  assert.equal(
    (migrationSql.match(/ENABLE ROW LEVEL SECURITY/gi) || []).length >= 4,
    true,
    "All 4 new tables must enable RLS"
  );

  const adminDashboard = readWorkspace("app/admin/page.tsx");
  assert.equal(adminDashboard.includes("<header"), false, "Admin dashboard must not duplicate header over AdminNavBar");
  assert.equal(adminDashboard.includes("Gross Commission Revenue"), true, "Must honestly label Gross Commission Revenue");
  assert.equal(adminDashboard.includes("/api/admin/audit"), true, "Must wire Audit & Security Logs viewer");

  const adminNavBar = readWorkspace("components/admin/AdminNavBar.tsx");
  assert.equal(adminNavBar.includes("AdminNotificationCenter"), true);
  assert.equal(
    adminNavBar.includes("AdminThemeSwitcher") || adminNavBar.includes("ThemeToggle"),
    true
  );

  const adminPartnersPage = readWorkspace("app/admin/partners/page.tsx");
  assert.equal(adminPartnersPage.includes("AdminPartnerApplicationModal"), true);
  assert.equal(adminPartnersPage.includes("AdminPartnerActivityPanel"), true);
  assert.equal(adminPartnersPage.includes("partner_auto_approval_enabled"), true);

  const partnerRegisterPage = readWorkspace("app/partner-register/page.tsx");
  assert.equal(partnerRegisterPage.includes("sessionStorage"), true, "Must recover draft across email confirmation");
  assert.equal(partnerRegisterPage.includes("kyc_consent_accepted"), true);
  assert.equal(partnerRegisterPage.includes("Masked Aadhaar"), true);

  const partnerPortalPage = readWorkspace("app/partner/page.tsx");
  assert.equal(partnerPortalPage.includes("PartnerDocumentsVerificationPanel"), true);

  const storefrontHeader = readWorkspace("components/layout/Header.tsx");
  assert.equal(storefrontHeader.includes("/admin/partners"), true);
});
