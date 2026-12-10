import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerHooks } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2);
      const candidates = [
        path.join(ROOT, rel),
        path.join(ROOT, `${rel}.ts`),
        path.join(ROOT, `${rel}.tsx`),
        path.join(ROOT, `${rel}.mjs`),
        path.join(ROOT, `${rel}.js`),
        path.join(ROOT, rel, "index.ts"),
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
    return nextResolve(specifier, context);
  },
});

const {
  buildAuthenticatedRateLimitKey,
  checkRateLimit,
  getRateLimitBucketCount,
  getRequestClientKey,
  MAX_RATE_LIMIT_BUCKETS,
  resetRateLimitStore,
  UNVERIFIED_IP_SENTINEL,
} = await import("../lib/rate-limit.ts");
const {
  checkAssistantRateLimit,
  getAssistantRateLimitKeyCount,
  MAX_ASSISTANT_RATE_LIMIT_KEYS,
  resetAssistantRateLimitStore,
} = await import("../lib/ai-assistant.ts");
const { timingSafeEqualStrings } = await import("../lib/security-compare.ts");
const { createInvoiceToken, verifyInvoiceToken } = await import("../lib/invoice-token.ts");
const { validateVideoContainerBuffer } = await import("../lib/video-validation.ts");

function readSource(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// =====================================================
// BINARY VIDEO CONTAINER FIXTURE BUILDERS (SF-SEC-012)
// =====================================================

function isoBox(type, payload) {
  const buf = Buffer.alloc(8 + payload.length);
  buf.writeUInt32BE(buf.length, 0);
  buf.write(type, 4, 4, "ascii");
  payload.copy(buf, 8);
  return buf;
}

function ftypBox(majorBrand, compatibleBrands = []) {
  const payload = Buffer.alloc(8 + compatibleBrands.length * 4);
  payload.write(majorBrand, 0, 4, "ascii");
  payload.writeUInt32BE(0, 4);
  compatibleBrands.forEach((brand, idx) => {
    payload.write(brand, 8 + idx * 4, 4, "ascii");
  });
  return isoBox("ftyp", payload);
}

function mvhdBox(version = 0) {
  const payload = Buffer.alloc(version === 1 ? 112 : 100);
  payload[0] = version;
  return isoBox("mvhd", payload);
}

function hdlrBox(handlerType, componentType = "\0\0\0\0") {
  // FullBox: 4 bytes version+flags, 4 bytes pre_defined/component_type, 4 bytes handler_type, 12 bytes reserved + name
  const payload = Buffer.alloc(28);
  payload.write(componentType, 4, 4, "ascii");
  payload.write(handlerType, 8, 4, "ascii");
  return isoBox("hdlr", payload);
}

function vmhdBox() {
  const payload = Buffer.alloc(12);
  payload[3] = 1; // flags = 1
  return isoBox("vmhd", payload);
}

function smhdBox() {
  return isoBox("smhd", Buffer.alloc(8));
}

function stsdBox(codecFourCC = "avc1", entryCount = 1) {
  if (entryCount === 0) {
    const payload = Buffer.alloc(8);
    payload.writeUInt32BE(0, 4);
    return isoBox("stsd", payload);
  }
  const sampleEntry = isoBox(codecFourCC, Buffer.alloc(16));
  const header = Buffer.alloc(8);
  header.writeUInt32BE(entryCount, 4);
  return isoBox("stsd", Buffer.concat([header, sampleEntry]));
}

function buildTrak({ handlerType, componentType, mediaHeader, codecFourCC, entryCount = 1 }) {
  const stbl = isoBox("stbl", stsdBox(codecFourCC, entryCount));
  const minf = isoBox("minf", Buffer.concat([mediaHeader, stbl]));
  const mdia = isoBox("mdia", Buffer.concat([hdlrBox(handlerType, componentType), minf]));
  return isoBox("trak", mdia);
}

function buildStandardMp4({ mdatBeforeMoov = false, majorBrand = "isom", brands = ["isom", "iso2", "avc1", "mp41"], includeAudio = false } = {}) {
  const tracks = [
    buildTrak({ handlerType: "vide", mediaHeader: vmhdBox(), codecFourCC: "avc1" }),
  ];
  if (includeAudio) {
    tracks.push(buildTrak({ handlerType: "soun", mediaHeader: smhdBox(), codecFourCC: "mp4a" }));
  }
  const moov = isoBox("moov", Buffer.concat([mvhdBox(0), ...tracks]));
  const mdat = isoBox("mdat", Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1e]));
  const ftyp = ftypBox(majorBrand, brands);
  return mdatBeforeMoov
    ? Buffer.concat([ftyp, mdat, moov])
    : Buffer.concat([ftyp, moov, mdat]);
}

function buildQuickTimeMov({ legacyNoFtyp = false, audioOnly = false } = {}) {
  const track = audioOnly
    ? buildTrak({ handlerType: "soun", componentType: "mhlr", mediaHeader: smhdBox(), codecFourCC: "mp4a" })
    : buildTrak({ handlerType: "vide", componentType: "mhlr", mediaHeader: vmhdBox(), codecFourCC: "hvc1" });
  const moov = isoBox("moov", Buffer.concat([mvhdBox(0), track]));
  const mdat = isoBox("mdat", Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]));
  if (legacyNoFtyp) {
    const wide = isoBox("wide", Buffer.alloc(0));
    return Buffer.concat([wide, mdat, moov]);
  }
  return Buffer.concat([ftypBox("qt  ", ["qt  "]), moov, mdat]);
}

function ebmlVintSize(size) {
  if (size < 127) {
    return Buffer.from([0x80 | size]);
  }
  if (size < 16383) {
    return Buffer.from([0x40 | (size >> 8), size & 0xff]);
  }
  throw new Error("Fixture size too large for test helper");
}

function ebmlElem(idBytes, payload, { unknownSize = false } = {}) {
  const idBuf = Buffer.from(idBytes);
  const sizeBuf = unknownSize
    ? Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
    : ebmlVintSize(payload.length);
  return Buffer.concat([idBuf, sizeBuf, payload]);
}

function buildWebmFixture({ docType = "webm", trackType = 1, streamingUnknownSize = false } = {}) {
  const docTypeEl = ebmlElem([0x42, 0x82], Buffer.from(docType, "ascii"));
  const ebmlHeader = ebmlElem([0x1a, 0x45, 0xdf, 0xa3], docTypeEl);

  const trackNumber = ebmlElem([0xd7], Buffer.from([0x01]));
  const trackTypeEl = ebmlElem([0x83], Buffer.from([trackType]));
  const trackEntry = ebmlElem([0xae], Buffer.concat([trackNumber, trackTypeEl]));
  const tracks = ebmlElem([0x16, 0x54, 0xae, 0x6b], trackEntry);
  const cluster = ebmlElem([0x1f, 0x43, 0xb6, 0x75], Buffer.from([0xe7, 0x81, 0x00]), {
    unknownSize: streamingUnknownSize,
  });
  const segment = ebmlElem([0x18, 0x53, 0x80, 0x67], Buffer.concat([tracks, cluster]), {
    unknownSize: streamingUnknownSize,
  });

  return Buffer.concat([ebmlHeader, segment]);
}

// =====================================================
// 1. SF-SEC-004: TRUSTED IP, VERIFIED USER.ID & OPTION A
// =====================================================

test("SF-SEC-004: getRequestClientKey ignores spoofed X-Forwarded-For, X-Real-IP, and raw Bearer headers", () => {
  const prevVercel = process.env.VERCEL;
  try {
    delete process.env.VERCEL;
    const req = new Request("https://www.swamyfoods.co.in/api/newsletter", {
      headers: {
        "x-forwarded-for": "1.2.3.4, 5.6.7.8",
        "x-real-ip": "9.9.9.9",
        authorization: "Bearer forged-random-token-value",
      },
    });
    assert.equal(getRequestClientKey(req), UNVERIFIED_IP_SENTINEL);

    process.env.VERCEL = "1";
    const vercelReq = new Request("https://www.swamyfoods.co.in/api/newsletter", {
      headers: {
        "x-forwarded-for": "198.51.100.77",
        "x-real-ip": "198.51.100.88",
        "x-vercel-forwarded-for": "203.0.113.42",
      },
    });
    assert.equal(getRequestClientKey(vercelReq), "203.0.113.42");
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

test("SF-SEC-004: verified Supabase user.id keys persist across token refresh and strip missing-IP suffixes", () => {
  resetRateLimitStore();
  const userId = "11111111-2222-4333-8444-555555555555";
  const key = buildAuthenticatedRateLimitKey("support_ticket_create", userId);
  assert.equal(key, `support_ticket_create:user:${userId}`);

  // Enforce strictly per verified user.id regardless of missing IP sentinel
  const keyWithMissingIp = `admin_refund:${userId}:${UNVERIFIED_IP_SENTINEL}`;
  assert.equal(checkRateLimit({ key: keyWithMissingIp, limit: 2, windowMs: 60_000, nowMs: 1000 }).allowed, true);
  assert.equal(checkRateLimit({ key: keyWithMissingIp, limit: 2, windowMs: 60_000, nowMs: 1001 }).allowed, true);
  assert.equal(checkRateLimit({ key: keyWithMissingIp, limit: 2, windowMs: 60_000, nowMs: 1002 }).allowed, false);

  // Different verified user is completely isolated
  const otherUserKey = `admin_refund:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee:${UNVERIFIED_IP_SENTINEL}`;
  assert.equal(checkRateLimit({ key: otherUserKey, limit: 2, windowMs: 60_000, nowMs: 1003 }).allowed, true);
});

test("SF-SEC-004 OPTION A: Production missing trusted IP fails open on customer-critical routes and emits throttled SF_TRUSTED_IP_MISSING structured log without PII", () => {
  resetRateLimitStore();
  const prevVercel = process.env.VERCEL;
  const capturedLogs = [];
  const origError = console.error;
  console.error = (...args) => capturedLogs.push(args.join(" "));

  try {
    process.env.VERCEL = "1";
    const req = new Request("https://www.swamyfoods.co.in/api/razorpay/order", {
      headers: {
        authorization: "Bearer secret-should-never-be-logged",
        cookie: "session=secret-cookie",
      },
    });

    // Even well above the per-IP limit (2), Option A fail-open allows requests (zero rate-limit protection during missing-IP anomaly)
    for (let i = 0; i < 10; i += 1) {
      const res = checkRateLimit({
        key: `razorpay_order:${UNVERIFIED_IP_SENTINEL}`,
        limit: 2,
        windowMs: 60_000,
        nowMs: 10_000 + i * 100,
        request: req,
      });
      assert.equal(res.allowed, true);
    }

    // Throttled: only 1 log emitted within the 60s window
    assert.equal(capturedLogs.length, 1);
    const parsed = JSON.parse(capturedLogs[0]);
    assert.equal(parsed.event, "SF_TRUSTED_IP_MISSING");
    assert.equal(parsed.route_prefix, "razorpay_order");
    assert.equal(parsed.policy_applied, "fail-open");
    assert.equal(parsed.topology, "vercel");
    assert.equal(parsed.has_vercel_forwarded_for, false);
    assert.equal(parsed.occurrences_in_window, 1);
    assert.equal(capturedLogs[0].includes("secret-should-never-be-logged"), false);
    assert.equal(capturedLogs[0].includes("secret-cookie"), false);

    // After 60s window elapses, next occurrence logs aggregated count (9 suppressed + 1 current = 10)
    checkRateLimit({
      key: `razorpay_order:${UNVERIFIED_IP_SENTINEL}`,
      limit: 2,
      windowMs: 60_000,
      nowMs: 75_000,
      request: req,
    });
    assert.equal(capturedLogs.length, 2);
    const second = JSON.parse(capturedLogs[1]);
    assert.equal(second.occurrences_in_window, 10);
  } finally {
    console.error = origError;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

test("SF-SEC-004: Production aggregate policy isolates unverified-origin spam ceiling from legitimate verified Vercel IPs", () => {
  resetRateLimitStore();
  const prevVercel = process.env.VERCEL;
  const origError = console.error;
  console.error = () => {};

  try {
    process.env.VERCEL = "1";
    // Exhaust aggregate safety ceiling (max(6 * 10, 120) = 120) for unverified newsletter traffic
    for (let i = 0; i < 120; i += 1) {
      const res = checkRateLimit({
        key: `newsletter:${UNVERIFIED_IP_SENTINEL}`,
        limit: 6,
        windowMs: 60_000,
        nowMs: 100_000 + i,
        unverifiedPolicy: "aggregate",
      });
      assert.equal(res.allowed, true);
    }
    const blocked = checkRateLimit({
      key: `newsletter:${UNVERIFIED_IP_SENTINEL}`,
      limit: 6,
      windowMs: 60_000,
      nowMs: 100_200,
      unverifiedPolicy: "aggregate",
    });
    assert.equal(blocked.allowed, false);

    // Legitimate Vercel customer with verified x-vercel-forwarded-for is completely unaffected
    const legit = checkRateLimit({
      key: "newsletter:203.0.113.55",
      limit: 6,
      windowMs: 60_000,
      nowMs: 100_201,
      unverifiedPolicy: "aggregate",
    });
    assert.equal(legit.allowed, true);
  } finally {
    console.error = origError;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

test("SF-SEC-004: Local non-production runtime does not lock out anonymous requests on missing trusted IP and enforces MAX_RATE_LIMIT_BUCKETS", () => {
  resetRateLimitStore();
  const prevVercel = process.env.VERCEL;
  const prevNodeEnv = process.env.NODE_ENV;
  try {
    delete process.env.VERCEL;
    process.env.NODE_ENV = "test";
    for (let i = 0; i < 20; i += 1) {
      assert.equal(
        checkRateLimit({
          key: `newsletter:${UNVERIFIED_IP_SENTINEL}`,
          limit: 2,
          windowMs: 60_000,
          nowMs: 200_000 + i,
          unverifiedPolicy: "aggregate",
        }).allowed,
        true
      );
    }
    assert.ok(MAX_RATE_LIMIT_BUCKETS >= 10_000);
    assert.equal(getRateLimitBucketCount(), 0);
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

// =====================================================
// 2. SF-SEC-005: AI ASSISTANT RATE LIMIT & PRUNING
// =====================================================

test("SF-SEC-005: checkAssistantRateLimit enforces 18/min per instance, prunes stale keys, and assistant route removes spoofable IP extraction", () => {
  resetAssistantRateLimitStore();
  for (let i = 0; i < 18; i += 1) {
    assert.equal(checkAssistantRateLimit("user:abc", 1_000 + i).allowed, true);
  }
  const blocked = checkAssistantRateLimit("user:abc", 1_050);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);

  // After window expires (>60s), stale keys are pruned cleanly
  assert.equal(checkAssistantRateLimit("user:new", 100_000).allowed, true);
  assert.equal(getAssistantRateLimitKeyCount(), 1);
  assert.equal(MAX_ASSISTANT_RATE_LIMIT_KEYS, 10_000);

  const chatSrc = readSource("app/api/assistant/chat/route.ts");
  assert.equal(chatSrc.includes("extractClientIp"), false);
  assert.equal(chatSrc.includes("extractTrustedClientIp"), true);
  assert.equal(chatSrc.includes('unverifiedPolicy: "aggregate"'), true);
});

// =====================================================
// 3. SF-SEC-006 – SF-SEC-011A: ROUTE HARDENING CHECKS
// =====================================================

test("SF-SEC-006: /api/analytics/event enforces auth on login_success/logout, trusted IP, bounded details, and strips public GPS", () => {
  const src = readSource("app/api/analytics/event/route.ts");
  assert.equal(src.includes('x-forwarded-for'), false);
  assert.equal(src.includes("extractTrustedClientIp"), true);
  assert.equal(src.includes('new Set(["login_success", "logout"])'), true);
  assert.equal(src.includes("AUTH_REQUIRED_EVENTS.has(eventType) && !userId"), true);
  assert.equal(src.includes("MAX_DETAILS_BYTES = 2048"), true);
  assert.equal(src.includes("MAX_USER_AGENT_LEN = 300"), true);
  assert.equal(src.includes("latitude: null"), true);
  assert.equal(src.includes("longitude: null"), true);
  assert.equal(src.includes("location_consent: false"), true);
});

test("SF-SEC-007: lib/partner-kyc.ts delegates extractRequestIp to extractTrustedClientIp", () => {
  const src = readSource("lib/partner-kyc.ts");
  assert.equal(src.includes('import { extractTrustedClientIp } from "@/lib/security-ip"'), true);
  assert.equal(src.includes("return extractTrustedClientIp(request).ip;"), true);
  assert.equal(src.includes('request.headers.get("x-forwarded-for")'), false);
});

test("SF-SEC-008: newsletter source is allowlisted and admin homepage CSV export neutralizes formula triggers", () => {
  const newsletterSrc = readSource("app/api/newsletter/route.ts");
  assert.equal(newsletterSrc.includes("VALID_SOURCES"), true);
  assert.equal(newsletterSrc.includes('unverifiedPolicy: "aggregate"'), true);

  const homepageSrc = readSource("app/admin/homepage/page.tsx");
  assert.equal(homepageSrc.includes("/^[=+\\-@\\t\\r]/.test(raw)"), true);
});

test("SF-SEC-009, SF-SEC-010, SF-SEC-011A: support tickets, customer preferences, and referral GET lookup are hardened", () => {
  const ticketsSrc = readSource("app/api/support/tickets/route.ts");
  assert.equal(ticketsSrc.includes("sanitizeAiTranscript"), true);
  assert.equal(ticketsSrc.includes('buildAuthenticatedRateLimitKey("support_ticket_create"'), true);
  assert.equal(ticketsSrc.includes('buildAuthenticatedRateLimitKey("support_ticket_reply"'), true);

  const prefsSrc = readSource("app/api/account/preferences/route.ts");
  assert.equal(prefsSrc.includes("sanitizeNotificationPreferences"), true);
  assert.equal(prefsSrc.includes("sanitizeGiftPreferences"), true);
  assert.equal(prefsSrc.includes("...raw.notification_preferences"), false);
  assert.equal(prefsSrc.includes("...raw.gift_preferences"), false);

  const refSrc = readSource("app/api/referrals/attribute/route.ts");
  assert.equal(refSrc.includes("referral_lookup:"), true);
  assert.equal(refSrc.includes('unverifiedPolicy: "aggregate"'), true);
});

// =====================================================
// 4. SF-SEC-012: STRUCTURAL VIDEO CONTAINER VALIDATION
// =====================================================

test("SF-SEC-012: accepts genuine MP4, multi-track MP4, iPhone/modern MOV, legacy MOV, Android MP4 (mdat before moov), and WebM (fixed & browser MediaRecorder streaming)", () => {
  // 1. Standard MP4 (faststart: moov before mdat)
  const stdMp4 = buildStandardMp4();
  assert.deepEqual(validateVideoContainerBuffer(stdMp4, "video/mp4"), {
    ok: true,
    container: "mp4",
    hasVideoTrack: true,
  });

  // 2. Multi-track MP4 (video + audio)
  const multiMp4 = buildStandardMp4({ includeAudio: true });
  assert.equal(validateVideoContainerBuffer(multiMp4, "video/mp4").ok, true);

  // 3. Android camera MP4 (mp42/3gp4 brands, mdat BEFORE moov)
  const androidMp4 = buildStandardMp4({
    mdatBeforeMoov: true,
    majorBrand: "mp42",
    brands: ["isom", "mp42", "3gp4"],
  });
  assert.deepEqual(validateVideoContainerBuffer(androidMp4, "video/mp4"), {
    ok: true,
    container: "mp4",
    hasVideoTrack: true,
  });

  // 4. Modern iPhone/macOS QuickTime MOV (ftyp:qt   + hvc1 + mhlr/vide)
  const iphoneMov = buildQuickTimeMov({ legacyNoFtyp: false });
  assert.deepEqual(validateVideoContainerBuffer(iphoneMov, "video/quicktime"), {
    ok: true,
    container: "quicktime",
    hasVideoTrack: true,
  });

  // 5. Legacy QuickTime MOV (no ftyp: wide + mdat + moov)
  const legacyMov = buildQuickTimeMov({ legacyNoFtyp: true });
  assert.deepEqual(validateVideoContainerBuffer(legacyMov, "video/quicktime"), {
    ok: true,
    container: "quicktime",
    hasVideoTrack: true,
  });

  // 6. Fixed-size WebM (FFmpeg style)
  const fixedWebm = buildWebmFixture({ docType: "webm", trackType: 1, streamingUnknownSize: false });
  assert.deepEqual(validateVideoContainerBuffer(fixedWebm, "video/webm"), {
    ok: true,
    container: "webm",
    hasVideoTrack: true,
  });

  // 7. Browser-recorded MediaRecorder WebM (unknown-size Segment & Cluster)
  const recorderWebm = buildWebmFixture({ docType: "webm", trackType: 1, streamingUnknownSize: true });
  assert.deepEqual(validateVideoContainerBuffer(recorderWebm, "video/webm"), {
    ok: true,
    container: "webm",
    hasVideoTrack: true,
  });
});

test("SF-SEC-012: rejects audio-only MP4/M4A/MOV/WebM, Matroska as WebM, dummy moov/trak, malformed containers, and spoofed non-video files", () => {
  // 1. Valid audio-only MP4 / M4A uploaded as video/mp4
  const audioOnlyMp4 = Buffer.concat([
    ftypBox("M4A ", ["M4A ", "isom", "mp42"]),
    isoBox("moov", Buffer.concat([
      mvhdBox(0),
      buildTrak({ handlerType: "soun", mediaHeader: smhdBox(), codecFourCC: "mp4a" }),
    ])),
    isoBox("mdat", Buffer.from([0xde, 0xad, 0xbe, 0xef])),
  ]);
  assert.equal(validateVideoContainerBuffer(audioOnlyMp4, "video/mp4").ok, false);

  // 2. Valid audio-only QuickTime MOV uploaded as video/quicktime
  const audioOnlyMov = buildQuickTimeMov({ legacyNoFtyp: false, audioOnly: true });
  assert.equal(validateVideoContainerBuffer(audioOnlyMov, "video/quicktime").ok, false);

  // 3. Valid audio-only WebM (TrackType = 2)
  const audioOnlyWebm = buildWebmFixture({ docType: "webm", trackType: 2 });
  assert.equal(validateVideoContainerBuffer(audioOnlyWebm, "video/webm").ok, false);

  // 4. Matroska (.mkv) uploaded as video/webm MUST be rejected
  const matroskaAsWebm = buildWebmFixture({ docType: "matroska", trackType: 1 });
  assert.equal(validateVideoContainerBuffer(matroskaAsWebm, "video/webm").ok, false);

  // 5. Dummy moov with mvhd + empty trak (no mdia/hdlr/vmhd/stsd)
  const dummyMoov = Buffer.concat([
    ftypBox("isom", ["isom"]),
    isoBox("moov", Buffer.concat([mvhdBox(0), isoBox("trak", Buffer.alloc(16))])),
    isoBox("mdat", Buffer.from([1, 2, 3, 4])),
  ]);
  assert.equal(validateVideoContainerBuffer(dummyMoov, "video/mp4").ok, false);

  // 6. Metadata-only trak & empty stsd (entry_count = 0)
  const metaOnlyMp4 = Buffer.concat([
    ftypBox("isom", ["isom"]),
    isoBox("moov", Buffer.concat([
      mvhdBox(0),
      buildTrak({ handlerType: "meta", mediaHeader: vmhdBox(), codecFourCC: "avc1" }),
    ])),
    isoBox("mdat", Buffer.from([1, 2, 3, 4])),
  ]);
  assert.equal(validateVideoContainerBuffer(metaOnlyMp4, "video/mp4").ok, false);

  const emptyStsdMp4 = Buffer.concat([
    ftypBox("isom", ["isom"]),
    isoBox("moov", Buffer.concat([
      mvhdBox(0),
      buildTrak({ handlerType: "vide", mediaHeader: vmhdBox(), codecFourCC: "avc1", entryCount: 0 }),
    ])),
    isoBox("mdat", Buffer.from([1, 2, 3, 4])),
  ]);
  assert.equal(validateVideoContainerBuffer(emptyStsdMp4, "video/mp4").ok, false);

  // 7. Malformed box size (size = 4) and trailing HTML payload appended after valid MP4
  const illegalBoxSize = Buffer.from([0x00, 0x00, 0x00, 0x04, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  assert.equal(validateVideoContainerBuffer(illegalBoxSize, "video/mp4").ok, false);

  const trailingGarbage = Buffer.concat([buildStandardMp4(), Buffer.from("<script>alert(1)</script>")]);
  assert.equal(validateVideoContainerBuffer(trailingGarbage, "video/mp4").ok, false);

  // 8. Spoofed HTML, SVG, PDF, PNG files
  assert.equal(validateVideoContainerBuffer(Buffer.from("<!DOCTYPE html><html></html>"), "video/mp4").ok, false);
  assert.equal(validateVideoContainerBuffer(Buffer.from("<svg onload=alert(1)></svg>"), "video/quicktime").ok, false);
  assert.equal(validateVideoContainerBuffer(Buffer.from("%PDF-1.7\n1 0 obj"), "video/webm").ok, false);
  assert.equal(validateVideoContainerBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "video/mp4").ok, false);

  // 9. Video reviews API route wires validateVideoContainerBuffer and randomUUID
  const routeSrc = readSource("app/api/admin/video-reviews/route.ts");
  assert.equal(routeSrc.includes("validateVideoContainerBuffer"), true);
  assert.equal(routeSrc.includes("randomUUID()"), true);
  assert.equal(routeSrc.includes("Math.random()"), false);
});

// =====================================================
// 5. SF-SEC-013, SF-SEC-014, SF-SEC-015 & SCOPE GUARD
// =====================================================

test("SF-SEC-014: timingSafeEqualStrings and verifyInvoiceToken handle matching, mismatched, and different-length values safely", () => {
  assert.equal(timingSafeEqualStrings("secret-alpha-123", "secret-alpha-123"), true);
  assert.equal(timingSafeEqualStrings("secret-alpha-123", "secret-alpha-124"), false);
  assert.equal(timingSafeEqualStrings("secret-alpha-123", "short"), false);
  assert.equal(timingSafeEqualStrings("", ""), false);
  assert.equal(timingSafeEqualStrings("abc", null), false);

  const prevSecret = process.env.INVOICE_SECRET;
  try {
    process.env.INVOICE_SECRET = "phase2-local-test-invoice-secret-32chars";
    const tok = createInvoiceToken("order-12345");
    assert.equal(verifyInvoiceToken("order-12345", tok), true);
    assert.equal(verifyInvoiceToken("order-12345", "too-short"), false);
    assert.equal(verifyInvoiceToken("order-12345", tok.slice(0, -1) + (tok.endsWith("0") ? "1" : "0")), false);
  } finally {
    if (prevSecret === undefined) delete process.env.INVOICE_SECRET;
    else process.env.INVOICE_SECRET = prevSecret;
  }

  assert.equal(readSource("app/api/referrals/lifecycle/route.ts").includes("timingSafeEqualStrings"), true);
  assert.equal(readSource("app/api/admin/order-alerts/route.ts").includes("timingSafeEqualStrings"), true);
});

test("SF-SEC-013 & SF-SEC-015: shipping-quote fallback warning exists without altering signing, and no-store headers are set on all 6 protected routes", () => {
  const quoteSrc = readSource("lib/shipping-quote-token.ts");
  assert.equal(quoteSrc.includes("warnedQuoteSecretFallback"), true);

  const noStoreRoutes = [
    "app/api/admin/video-reviews/route.ts",
    "app/api/admin/reports/route.ts",
    "app/api/admin/homepage/route.ts",
    "app/api/admin/settings/route.ts",
    "app/api/addresses/route.ts",
    "app/api/preferences/language/route.ts",
  ];
  for (const rel of noStoreRoutes) {
    assert.equal(
      readSource(rel).includes('"Cache-Control": "no-store"'),
      true,
      `Expected Cache-Control: no-store in ${rel}`
    );
  }
});
