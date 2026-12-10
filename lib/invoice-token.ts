import crypto from "crypto";
import { timingSafeEqualStrings } from "@/lib/security-compare";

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
  if (!orderId || !token || !process.env.INVOICE_SECRET) {
    return false;
  }

  const expected = createInvoiceToken(orderId);
  return timingSafeEqualStrings(expected, token);
}