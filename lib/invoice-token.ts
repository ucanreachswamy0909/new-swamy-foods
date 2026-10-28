import crypto from "crypto";

function getInvoiceSecret(): string {
  const secret = process.env.INVOICE_SECRET;

  if (!secret) {
    throw new Error("INVOICE_SECRET is missing in .env.local");
  }

  return secret;
}

// =====================================================
// CREATE SECURE INVOICE TOKEN
// =====================================================

export function createInvoiceToken(orderId: string): string {
  const secret = getInvoiceSecret();

  return crypto
    .createHmac("sha256", secret)
    .update(`swamy-foods-invoice:${orderId}`)
    .digest("hex");
}

// =====================================================
// VERIFY SECURE INVOICE TOKEN
// =====================================================

export function verifyInvoiceToken(
  orderId: string,
  token: string
): boolean {
  if (!orderId || !token) {
    return false;
  }

  const expected = createInvoiceToken(orderId);

  const expectedBuffer = Buffer.from(expected, "utf8");
  const tokenBuffer = Buffer.from(token, "utf8");

  if (expectedBuffer.length !== tokenBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(
    expectedBuffer,
    tokenBuffer
  );
}