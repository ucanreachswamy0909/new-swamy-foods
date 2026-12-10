import { createHmac, timingSafeEqual } from "node:crypto";
import Razorpay from "razorpay";

export type RazorpayMode = "live" | "test";

export type RazorpayResolvedConfig = {
  ok: true;
  mode: RazorpayMode;
  keyId: string;
  keySecret: string;
  webhookSecretConfigured: boolean;
  isProductionEnv: boolean;
};

export type RazorpayConfigError = {
  ok: false;
  mode: RazorpayMode | "unconfigured";
  isProductionEnv: boolean;
  webhookSecretConfigured: boolean;
  error: string;
  missingEnvVars: string[];
};

export type RazorpayPublicStatus = {
  configured: boolean;
  mode: RazorpayMode | "unconfigured";
  isProductionEnv: boolean;
  liveKeysConfigured: boolean;
  testKeysConfigured: boolean;
  webhookSecretConfigured: boolean;
  keyPrefix: "rzp_live" | "rzp_test" | null;
  statusMessage: string;
  missingEnvVars: string[];
};

type EnvRecord = Record<string, string | undefined>;

export function isProductionRuntime(env: EnvRecord = process.env): boolean {
  const vercelEnv = String(env.VERCEL_ENV || "").trim().toLowerCase();
  if (vercelEnv === "production") return true;
  if (vercelEnv === "preview" || vercelEnv === "development") return false;
  return String(env.NODE_ENV || "").trim().toLowerCase() === "production";
}

function detectKeyMode(keyId: string): RazorpayMode | null {
  if (keyId.startsWith("rzp_live_")) return "live";
  if (keyId.startsWith("rzp_test_")) return "test";
  return null;
}

/**
 * Resolves Razorpay credentials safely for Production (Live Mode) vs
 * Development/Staging (Test Mode).
 *
 * Precedence:
 * - Live mode:
 *   1. RAZORPAY_LIVE_KEY_ID + RAZORPAY_LIVE_KEY_SECRET
 *   2. RAZORPAY_KEY_ID / NEXT_PUBLIC_RAZORPAY_KEY_ID (must start with rzp_live_) + RAZORPAY_KEY_SECRET
 * - Test mode:
 *   1. RAZORPAY_TEST_KEY_ID + RAZORPAY_TEST_KEY_SECRET
 *   2. RAZORPAY_KEY_ID / NEXT_PUBLIC_RAZORPAY_KEY_ID (must start with rzp_test_) + RAZORPAY_KEY_SECRET
 *
 * In Production (`VERCEL_ENV === "production"`), Live keys are strictly required
 * unless `RAZORPAY_MODE=test` is explicitly set for a controlled staging environment.
 */
export function resolveRazorpayConfig(
  env: EnvRecord = process.env
): RazorpayResolvedConfig | RazorpayConfigError {
  const isProd = isProductionRuntime(env);
  const explicitMode = String(env.RAZORPAY_MODE || "")
    .trim()
    .toLowerCase();
  const webhookSecretConfigured = Boolean(
    String(env.RAZORPAY_WEBHOOK_SECRET || "").trim()
  );

  const liveKeyId = String(env.RAZORPAY_LIVE_KEY_ID || "").trim();
  const liveKeySecret = String(env.RAZORPAY_LIVE_KEY_SECRET || "").trim();
  const testKeyId = String(env.RAZORPAY_TEST_KEY_ID || "").trim();
  const testKeySecret = String(env.RAZORPAY_TEST_KEY_SECRET || "").trim();

  const legacyKeyId = String(
    env.RAZORPAY_KEY_ID || env.NEXT_PUBLIC_RAZORPAY_KEY_ID || ""
  ).trim();
  const legacyKeySecret = String(env.RAZORPAY_KEY_SECRET || "").trim();
  const legacyMode = detectKeyMode(legacyKeyId);

  const tryLive = (): RazorpayResolvedConfig | null => {
    if (liveKeyId && liveKeySecret) {
      if (detectKeyMode(liveKeyId) !== "live") {
        return null;
      }
      return {
        ok: true,
        mode: "live",
        keyId: liveKeyId,
        keySecret: liveKeySecret,
        webhookSecretConfigured,
        isProductionEnv: isProd,
      };
    }

    if (legacyKeyId && legacyKeySecret && legacyMode === "live") {
      return {
        ok: true,
        mode: "live",
        keyId: legacyKeyId,
        keySecret: legacyKeySecret,
        webhookSecretConfigured,
        isProductionEnv: isProd,
      };
    }

    return null;
  };

  const tryTest = (): RazorpayResolvedConfig | null => {
    if (testKeyId && testKeySecret) {
      if (detectKeyMode(testKeyId) !== "test") {
        return null;
      }
      return {
        ok: true,
        mode: "test",
        keyId: testKeyId,
        keySecret: testKeySecret,
        webhookSecretConfigured,
        isProductionEnv: isProd,
      };
    }

    if (legacyKeyId && legacyKeySecret && legacyMode === "test") {
      return {
        ok: true,
        mode: "test",
        keyId: legacyKeyId,
        keySecret: legacyKeySecret,
        webhookSecretConfigured,
        isProductionEnv: isProd,
      };
    }

    return null;
  };

  // Determine required mode
  const wantsLive =
    explicitMode === "live" || (explicitMode !== "test" && isProd);
  const wantsTest =
    explicitMode === "test" || (explicitMode !== "live" && !isProd);

  if (wantsLive) {
    const live = tryLive();
    if (live) return live;

    if (liveKeyId && detectKeyMode(liveKeyId) !== "live") {
      return {
        ok: false,
        mode: "unconfigured",
        isProductionEnv: isProd,
        webhookSecretConfigured,
        error:
          "RAZORPAY_LIVE_KEY_ID must be a valid Razorpay Live Key ID starting with rzp_live_.",
        missingEnvVars: ["RAZORPAY_LIVE_KEY_ID", "RAZORPAY_LIVE_KEY_SECRET"],
      };
    }

    if (legacyMode === "test") {
      return {
        ok: false,
        mode: "unconfigured",
        isProductionEnv: isProd,
        webhookSecretConfigured,
        error:
          "Production requires Razorpay Live credentials (rzp_live_*). Test keys are currently configured.",
        missingEnvVars: ["RAZORPAY_LIVE_KEY_ID", "RAZORPAY_LIVE_KEY_SECRET"],
      };
    }

    return {
      ok: false,
      mode: "unconfigured",
      isProductionEnv: isProd,
      webhookSecretConfigured,
      error:
        "Razorpay Live payment keys are not configured in Production environment variables.",
      missingEnvVars: [
        "RAZORPAY_LIVE_KEY_ID (or NEXT_PUBLIC_RAZORPAY_KEY_ID with rzp_live_*)",
        "RAZORPAY_LIVE_KEY_SECRET (or RAZORPAY_KEY_SECRET)",
      ],
    };
  }

  if (wantsTest) {
    const test = tryTest();
    if (test) return test;

    // In non-production, allow explicit live keys only if RAZORPAY_MODE=live (handled above).
    if (legacyMode === "live" || liveKeyId) {
      return {
        ok: false,
        mode: "unconfigured",
        isProductionEnv: isProd,
        webhookSecretConfigured,
        error:
          "Non-production environment detected. Configure Razorpay Test keys (rzp_test_*) or explicitly set RAZORPAY_MODE=live.",
        missingEnvVars: ["RAZORPAY_TEST_KEY_ID", "RAZORPAY_TEST_KEY_SECRET"],
      };
    }

    return {
      ok: false,
      mode: "unconfigured",
      isProductionEnv: isProd,
      webhookSecretConfigured,
      error:
        "Razorpay payment keys are not configured. Set RAZORPAY_TEST_KEY_ID and RAZORPAY_TEST_KEY_SECRET (or NEXT_PUBLIC_RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET).",
      missingEnvVars: [
        "NEXT_PUBLIC_RAZORPAY_KEY_ID",
        "RAZORPAY_KEY_SECRET",
      ],
    };
  }

  return {
    ok: false,
    mode: "unconfigured",
    isProductionEnv: isProd,
    webhookSecretConfigured,
    error: "Razorpay payment configuration is unavailable.",
    missingEnvVars: ["RAZORPAY_LIVE_KEY_ID", "RAZORPAY_LIVE_KEY_SECRET"],
  };
}

export function createRazorpayClient(env: EnvRecord = process.env): {
  razorpay: Razorpay;
  config: RazorpayResolvedConfig;
} {
  const resolved = resolveRazorpayConfig(env);
  if (!resolved.ok) {
    throw new Error(resolved.error);
  }

  return {
    razorpay: new Razorpay({
      key_id: resolved.keyId,
      key_secret: resolved.keySecret,
    }),
    config: resolved,
  };
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret?: string;
}): boolean {
  const secret =
    params.keySecret !== undefined
      ? params.keySecret
      : (() => {
          const resolved = resolveRazorpayConfig();
          return resolved.ok ? resolved.keySecret : "";
        })();

  if (
    !secret ||
    !params.orderId ||
    !params.paymentId ||
    !params.signature
  ) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest("hex");

  const expectedBuffer = Buffer.from(expected, "utf8");
  const suppliedBuffer = Buffer.from(params.signature, "utf8");

  return (
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: string;
  signature: string;
  webhookSecret?: string;
}): boolean {
  const secret =
    params.webhookSecret !== undefined
      ? params.webhookSecret
      : String(process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();

  if (!secret || !params.rawBody || !params.signature) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(params.rawBody, "utf8")
    .digest("hex");

  const expectedBuffer = Buffer.from(expected, "utf8");
  const suppliedBuffer = Buffer.from(params.signature.trim(), "utf8");

  return (
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
}

export function getRazorpayPublicStatus(
  env: EnvRecord = process.env
): RazorpayPublicStatus {
  const resolved = resolveRazorpayConfig(env);
  const liveKeyId = String(env.RAZORPAY_LIVE_KEY_ID || "").trim();
  const liveKeySecret = String(env.RAZORPAY_LIVE_KEY_SECRET || "").trim();
  const testKeyId = String(env.RAZORPAY_TEST_KEY_ID || "").trim();
  const testKeySecret = String(env.RAZORPAY_TEST_KEY_SECRET || "").trim();
  const legacyKeyId = String(
    env.RAZORPAY_KEY_ID || env.NEXT_PUBLIC_RAZORPAY_KEY_ID || ""
  ).trim();
  const legacyKeySecret = String(env.RAZORPAY_KEY_SECRET || "").trim();

  const liveKeysConfigured = Boolean(
    (liveKeyId.startsWith("rzp_live_") && liveKeySecret) ||
      (legacyKeyId.startsWith("rzp_live_") && legacyKeySecret)
  );
  const testKeysConfigured = Boolean(
    (testKeyId.startsWith("rzp_test_") && testKeySecret) ||
      (legacyKeyId.startsWith("rzp_test_") && legacyKeySecret)
  );

  if (resolved.ok) {
    return {
      configured: true,
      mode: resolved.mode,
      isProductionEnv: resolved.isProductionEnv,
      liveKeysConfigured,
      testKeysConfigured,
      webhookSecretConfigured: resolved.webhookSecretConfigured,
      keyPrefix: resolved.mode === "live" ? "rzp_live" : "rzp_test",
      statusMessage:
        resolved.mode === "live"
          ? resolved.webhookSecretConfigured
            ? "Razorpay Live Mode configured with webhook verification."
            : "Razorpay Live Mode keys active. Configure RAZORPAY_WEBHOOK_SECRET to enable webhook reconciliation."
          : "Razorpay Test Mode active (development/staging).",
      missingEnvVars: resolved.webhookSecretConfigured
        ? []
        : ["RAZORPAY_WEBHOOK_SECRET"],
    };
  }

  return {
    configured: false,
    mode: "unconfigured",
    isProductionEnv: resolved.isProductionEnv,
    liveKeysConfigured,
    testKeysConfigured,
    webhookSecretConfigured: resolved.webhookSecretConfigured,
    keyPrefix: null,
    statusMessage: resolved.error,
    missingEnvVars: resolved.missingEnvVars,
  };
}
