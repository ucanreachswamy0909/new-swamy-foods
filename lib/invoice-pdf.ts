/**
 * SWAMY FOODS — Official Order Invoice PDF Generator & Signed URL Helpers
 *
 * - Pure TypeScript PDF 1.4 generator (zero external npm dependencies).
 * - Uses ONLY verified saved order data and configured `sf_store_settings`.
 * - NEVER fabricates GSTIN, FSSAI, or tax rates.
 * - Strictly refuses to generate invoice PDFs for unpaid orders.
 * - Expiring HMAC-SHA256 signed URLs allow MSGINFO's server to fetch the
 *   invoice PDF securely for a short TTL (default 15 minutes) without
 *   predictable public links or permanent unauthenticated access.
 */

import crypto from "crypto";

export type InvoicePdfItem = {
  name: string;
  variantLabel?: string | null;
  quantity: number;
  unitPriceRupees: number;
  lineTotalRupees: number;
};

export type InvoicePdfStoreInfo = {
  businessName: string;
  legalEntityName?: string | null;
  gstin?: string | null;
  fssaiLicense?: string | null;
  supportEmail?: string | null;
  supportPhone?: string | null;
  businessAddress?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  invoiceFooterNote?: string | null;
};

export type InvoicePdfOrderData = {
  orderId: string;
  orderNumber: string;
  invoiceNumber: string;
  orderDateIso: string;
  paymentStatus: string;
  paymentMethod?: string | null;
  razorpayPaymentId?: string | null;
  customerName: string;
  customerPhone?: string | null;
  customerEmail?: string | null;
  shippingAddress?: string | null;
  shippingCity?: string | null;
  shippingState?: string | null;
  shippingPincode?: string | null;
  items: InvoicePdfItem[];
  subtotalRupees: number;
  discountRupees: number;
  shippingRupees: number;
  packagingRupees?: number;
  finalAmountRupees: number;
  store: InvoicePdfStoreInfo;
};

function getInvoicePdfSecret(
  env: Record<string, string | undefined> = process.env
): string {
  const secret = String(
    env.INVOICE_SECRET ||
      env.SUPABASE_SERVICE_ROLE_KEY ||
      env.RAZORPAY_KEY_SECRET ||
      ""
  ).trim();
  return secret;
}

export function formatInvoiceNumber(orderId: string): string {
  const clean = String(orderId || "")
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 8)
    .toUpperCase();
  return `INV-${clean || "ORDER"}`;
}

export function formatInvoiceFileName(invoiceNumber: string): string {
  const safe = String(invoiceNumber || "INV-ORDER")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 40);
  return `SwamyFoods-Invoice-${safe || "ORDER"}.pdf`;
}

/**
 * Create an expiring HMAC-SHA256 signature for `/api/invoice/[id]/pdf?exp=...&sig=...`.
 */
export function createSignedInvoicePdfToken(
  orderId: string,
  ttlSeconds = 900,
  env: Record<string, string | undefined> = process.env,
  nowMs = Date.now()
): { exp: number; sig: string } | null {
  const secret = getInvoicePdfSecret(env);
  if (!secret || !orderId.trim()) return null;
  const safeTtl = Math.max(60, Math.min(3600, Math.round(ttlSeconds)));
  const exp = Math.floor(nowMs / 1000) + safeTtl;
  const payload = `pdf:${orderId.trim()}:${exp}`;
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("hex");
  return { exp, sig };
}

/**
 * Constant-time verification of an expiring invoice PDF signature.
 */
export function verifySignedInvoicePdfToken(
  orderId: string,
  expRaw: string | number | null | undefined,
  sigRaw: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
  nowMs = Date.now()
): { valid: boolean; reason?: string } {
  const secret = getInvoicePdfSecret(env);
  if (!secret) {
    return { valid: false, reason: "Invoice signing secret not configured." };
  }
  const cleanOrderId = String(orderId || "").trim();
  const exp = Number(expRaw);
  const sig = String(sigRaw || "").trim();

  if (!cleanOrderId || !Number.isFinite(exp) || exp <= 0 || !sig) {
    return { valid: false, reason: "Missing invoice signature parameters." };
  }
  if (Math.floor(nowMs / 1000) > exp) {
    return { valid: false, reason: "Invoice download link has expired." };
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`pdf:${cleanOrderId}:${exp}`)
    .digest("hex");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expectedBuf.length) {
    return { valid: false, reason: "Invalid invoice signature." };
  }
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { valid: false, reason: "Invalid invoice signature." };
  }
  return { valid: true };
}

/**
 * Build a full public HTTPS expiring invoice PDF URL for MSGINFO `send-media`.
 * Returns null if site origin is missing or non-public (e.g. localhost).
 */
export function buildSignedInvoicePdfUrl(params: {
  orderId: string;
  ttlSeconds?: number;
  env?: Record<string, string | undefined>;
  nowMs?: number;
}): string | null {
  const env = params.env ?? process.env;
  const origin = String(
    env.NEXT_PUBLIC_SITE_URL || env.APP_URL || env.SITE_URL || ""
  )
    .trim()
    .replace(/\/+$/, "");

  if (!origin) return null;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname.endsWith(".local")
  ) {
    return null;
  }

  const signed = createSignedInvoicePdfToken(
    params.orderId,
    params.ttlSeconds ?? 900,
    env,
    params.nowMs
  );
  if (!signed) return null;

  return `${parsed.origin}/api/invoice/${encodeURIComponent(params.orderId.trim())}/pdf?exp=${signed.exp}&sig=${signed.sig}`;
}

function pdfAscii(text: string | number | null | undefined): string {
  return String(text ?? "")
    .replace(/₹/g, "Rs.")
    .replace(/—|–/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = pdfAscii(text);
  if (!clean) return [];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function money(val: number): string {
  const n = Number(val || 0);
  return `Rs. ${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
}

/**
 * Generate a real, standards-compliant PDF 1.4 Buffer for a verified paid Swamy Foods order.
 * Throws if paymentStatus !== "paid".
 */
export function generateSwamyFoodsInvoicePdf(data: InvoicePdfOrderData): Buffer {
  const payNorm = String(data.paymentStatus || "").trim().toLowerCase();
  if (payNorm !== "paid") {
    throw new Error("Invoices can only be generated for verified paid orders.");
  }

  const ops: string[] = [];
  const pushText = (
    x: number,
    y: number,
    text: string,
    size = 10,
    bold = false
  ) => {
    const safe = pdfAscii(text);
    if (!safe) return;
    ops.push(
      `BT /${bold ? "F2" : "F1"} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${safe}) Tj ET`
    );
  };
  const pushLine = (x1: number, y1: number, x2: number, y2: number, width = 0.7) => {
    ops.push(`${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  };

  // A4 dimensions: 595 x 842 pt
  let y = 795;

  // Header band
  pushText(45, y, data.store.businessName || "SWAMY FOODS - Madugula Halwa", 18, true);
  pushText(420, y, data.store.gstin ? "TAX INVOICE" : "ORDER INVOICE", 14, true);
  y -= 18;

  if (data.store.legalEntityName) {
    pushText(45, y, data.store.legalEntityName, 9, false);
    y -= 13;
  }

  const storeAddr = [
    data.store.businessAddress,
    data.store.city,
    data.store.state,
    data.store.pincode,
  ]
    .filter(Boolean)
    .join(", ");
  if (storeAddr) {
    for (const line of wrapText(storeAddr, 60).slice(0, 2)) {
      pushText(45, y, line, 9, false);
      y -= 12;
    }
  }

  const taxMeta: string[] = [];
  if (data.store.gstin) taxMeta.push(`GSTIN: ${data.store.gstin}`);
  if (data.store.fssaiLicense) taxMeta.push(`FSSAI: ${data.store.fssaiLicense}`);
  if (taxMeta.length > 0) {
    pushText(45, y, taxMeta.join("  |  "), 9, true);
    y -= 13;
  }

  const contactMeta = [data.store.supportPhone, data.store.supportEmail]
    .filter(Boolean)
    .join("  |  ");
  if (contactMeta) {
    pushText(45, y, contactMeta, 9, false);
    y -= 14;
  }

  pushLine(45, y, 550, y, 1.0);
  y -= 20;

  // Invoice & Customer two-column section
  const leftStartY = y;
  pushText(45, y, "BILL TO / SHIPPING DETAILS", 9, true);
  y -= 14;
  pushText(45, y, data.customerName || "Customer", 10, true);
  y -= 13;
  if (data.customerPhone) {
    pushText(45, y, `Phone: ${data.customerPhone}`, 9, false);
    y -= 12;
  }
  if (data.customerEmail) {
    pushText(45, y, `Email: ${data.customerEmail}`, 9, false);
    y -= 12;
  }
  const custAddr = [
    data.shippingAddress,
    data.shippingCity,
    data.shippingState,
    data.shippingPincode,
  ]
    .filter(Boolean)
    .join(", ");
  for (const line of wrapText(custAddr, 48).slice(0, 3)) {
    pushText(45, y, line, 9, false);
    y -= 12;
  }

  let ry = leftStartY;
  pushText(340, ry, "INVOICE METADATA", 9, true);
  ry -= 14;
  pushText(340, ry, `Invoice No: ${data.invoiceNumber}`, 9, true);
  ry -= 13;
  pushText(340, ry, `Order ID: ${data.orderNumber}`, 9, false);
  ry -= 13;
  const formattedDate = new Date(data.orderDateIso).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  pushText(340, ry, `Order Date: ${formattedDate}`, 9, false);
  ry -= 13;
  pushText(
    340,
    ry,
    `Payment: PAID (${String(data.paymentMethod || "Online").toUpperCase()})`,
    9,
    true
  );
  ry -= 13;
  if (data.razorpayPaymentId) {
    pushText(340, ry, `Ref: ${data.razorpayPaymentId}`, 8, false);
    ry -= 12;
  }

  y = Math.min(y, ry) - 12;
  pushLine(45, y, 550, y, 0.8);
  y -= 16;

  // Table header
  pushText(45, y, "ITEM DESCRIPTION", 9, true);
  pushText(335, y, "QTY", 9, true);
  pushText(390, y, "RATE", 9, true);
  pushText(475, y, "AMOUNT", 9, true);
  y -= 8;
  pushLine(45, y, 550, y, 0.6);
  y -= 15;

  // Table rows (up to 18 items cleanly on page 1)
  const itemsToRender = data.items.slice(0, 18);
  for (const item of itemsToRender) {
    const label = item.variantLabel
      ? `${item.name} (${item.variantLabel})`
      : item.name;
    const wrapped = wrapText(label, 46);
    pushText(45, y, wrapped[0] || "Item", 9, false);
    pushText(340, y, String(Math.max(1, Number(item.quantity || 1))), 9, false);
    pushText(390, y, money(item.unitPriceRupees), 9, false);
    pushText(475, y, money(item.lineTotalRupees), 9, false);
    y -= 14;
    if (wrapped[1]) {
      pushText(45, y, wrapped[1], 8, false);
      y -= 12;
    }
    if (y < 200) break;
  }

  if (data.items.length > itemsToRender.length) {
    pushText(
      45,
      y,
      `+ ${data.items.length - itemsToRender.length} additional item(s) included in order total`,
      8,
      false
    );
    y -= 14;
  }

  y -= 6;
  pushLine(45, y, 550, y, 0.8);
  y -= 18;

  // Totals block
  pushText(360, y, "Subtotal:", 10, false);
  pushText(475, y, money(data.subtotalRupees), 10, false);
  y -= 15;

  if (Number(data.discountRupees || 0) > 0) {
    pushText(360, y, "Discount:", 10, false);
    pushText(475, y, `- ${money(data.discountRupees)}`, 10, false);
    y -= 15;
  }

  pushText(360, y, "Shipping:", 10, false);
  pushText(475, y, money(data.shippingRupees), 10, false);
  y -= 15;

  if (Number(data.packagingRupees || 0) > 0) {
    pushText(360, y, "Packaging:", 10, false);
    pushText(475, y, money(data.packagingRupees || 0), 10, false);
    y -= 15;
  }

  pushLine(355, y + 4, 550, y + 4, 0.8);
  y -= 12;
  pushText(360, y, "GRAND TOTAL:", 11, true);
  pushText(470, y, money(data.finalAmountRupees), 11, true);
  y -= 28;

  // Footer
  const footer =
    data.store.invoiceFooterNote ||
    "Thank you for ordering from SWAMY FOODS. This is a computer-generated invoice for your verified paid order.";
  for (const line of wrapText(footer, 86).slice(0, 3)) {
    pushText(45, y, line, 8, false);
    y -= 11;
  }

  const streamContent = ops.join("\n");
  const streamBytes = Buffer.byteLength(streamContent, "utf8");

  // Assemble minimal valid PDF 1.4 with xref table
  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
    `6 0 obj\n<< /Length ${streamBytes} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  const header = "%PDF-1.4\n";
  const chunks: string[] = [header];
  const offsets: number[] = [0];
  let byteOffset = Buffer.byteLength(header, "utf8");

  for (const obj of objects) {
    offsets.push(byteOffset);
    chunks.push(obj);
    byteOffset += Buffer.byteLength(obj, "utf8");
  }

  const xrefOffset = byteOffset;
  chunks.push(`xref\n0 ${objects.length + 1}\n`);
  chunks.push("0000000000 65535 f \n");
  for (let i = 1; i < offsets.length; i += 1) {
    chunks.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  chunks.push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  return Buffer.from(chunks.join(""), "utf8");
}
