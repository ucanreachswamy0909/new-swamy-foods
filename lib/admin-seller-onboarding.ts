/**
 * SWAMY FOODS — Phase 1: Admin-Created Seller Account Validation,
 * Unique Seller ID Generation, Safe Customer-to-Seller Upgrade Guard,
 * and Restricted Bank Account Masking.
 *
 * Security Guarantees:
 * - Never exposes permanent passwords to Admin (invite/reset flow only).
 * - Never overwrites an existing Admin role accidentally.
 * - Allows upgrading an existing Customer ('retail') to 'business_partner'
 *   without creating a duplicate Supabase Auth identity.
 * - Never logs or returns full bank account numbers, raw Aadhaar, or tokens.
 */

import crypto from "crypto";
import { maskSensitiveId } from "@/lib/partner-kyc";
import type { SfRole } from "@/lib/auth-helpers";

export type SellerPricingModel = "commission" | "admin_final_price";

export type KycVerificationChoice =
  | "not_uploaded"
  | "uploaded"
  | "under_review"
  | "verified"
  | "rejected";

export type ValidatedBankInput = {
  account_holder_name: string;
  bank_name: string;
  ifsc_code: string;
  masked_account_number: string;
  account_last4: string;
  account_type: "savings" | "current";
  upi_id: string | null;
};

export type ValidatedCreateSellerInput = {
  owner_name: string;
  mobile: string;
  email: string;
  business_name: string;
  address: string;
  state: string;
  district: string;
  pincode: string;
  business_category: string;
  food_type: string;
  description: string;
  shop_licence_number: string | null;
  gst_number: string | null;
  fssai_number: string | null;
  aadhaar_masked_ref: string | null;
  aadhaar_status: KycVerificationChoice;
  pan_masked_ref: string | null;
  pan_status: KycVerificationChoice;
  pricing_model: SellerPricingModel;
  commission_rate_pct: number | null;
  commission_agreement_notes: string | null;
  payout_agreement_notes: string | null;
  admin_notes: string | null;
  bank_details: ValidatedBankInput | null;
  send_invitation: boolean;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PINCODE_RE = /^[1-9][0-9]{5}$/;

const VALID_KYC_STATUSES = new Set<KycVerificationChoice>([
  "not_uploaded",
  "uploaded",
  "under_review",
  "verified",
  "rejected",
]);

/**
 * Normalizes an Indian mobile number to 10 digits (stripping +91 / 0 / spaces).
 */
export function normalizeIndianMobile(raw: string): string | null {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return digits;
  }
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits.slice(2))) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0") && /^[6-9]/.test(digits.slice(1))) {
    return digits.slice(1);
  }
  return null;
}

/**
 * Generates a unique human-readable Seller ID (e.g., SF-SLR-2611-A7F3C2).
 */
export function generateUniqueSellerCode(now: Date = new Date()): string {
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `SF-SLR-${yy}${mm}-${rand}`;
}

/**
 * Masks a bank account number so only the last 4 digits are retained for display.
 */
export function maskBankAccountNumber(rawAccount: string): {
  masked: string;
  last4: string;
} | null {
  const digits = String(rawAccount || "").replace(/[^0-9]/g, "");
  if (digits.length < 9 || digits.length > 18) {
    return null;
  }
  const last4 = digits.slice(-4);
  return {
    masked: `${"X".repeat(Math.max(5, digits.length - 4))}${last4}`,
    last4,
  };
}

/**
 * Enforces safe existing-account role transition rules when Admin creates a Seller:
 * - 'admin' -> STRICTLY BLOCKED (never overwrite an Admin role accidentally).
 * - 'business_partner' -> BLOCKED as duplicate seller identity.
 * - 'retail' -> ALLOWED (upgrade existing Customer to Seller without duplicate Auth user).
 * - null -> ALLOWED (brand new Auth user + invitation flow).
 */
export function evaluateExistingAccountUpgrade(existingRole: SfRole | string | null): {
  allowed: boolean;
  mode: "new_user" | "upgrade_customer" | "blocked";
  error?: string;
} {
  if (!existingRole) {
    return { allowed: true, mode: "new_user" };
  }
  const normalized = String(existingRole).trim().toLowerCase();
  if (normalized === "admin") {
    return {
      allowed: false,
      mode: "blocked",
      error:
        "This email belongs to an active Admin account. Admin roles can never be overwritten as a Seller.",
    };
  }
  if (normalized === "business_partner") {
    return {
      allowed: false,
      mode: "blocked",
      error: "A Seller / Business Partner account already exists for this email or mobile number.",
    };
  }
  if (normalized === "retail" || normalized === "customer") {
    return { allowed: true, mode: "upgrade_customer" };
  }
  return {
    allowed: false,
    mode: "blocked",
    error: "Existing account has an unrecognized role and cannot be automatically converted.",
  };
}

/**
 * Validates and sanitizes the Admin "Create Seller" / "Edit Seller" payload.
 */
export function validateAdminSellerInput(
  raw: Record<string, unknown>,
  options: { isEdit?: boolean } = {}
): { ok: true; data: ValidatedCreateSellerInput } | { ok: false; error: string } {
  const owner_name = String(raw.owner_name || raw.seller_name || "").trim().slice(0, 120);
  if (owner_name.length < 2) {
    return { ok: false, error: "Seller / Owner Name is required (at least 2 characters)." };
  }

  const business_name = String(raw.business_name || "").trim().slice(0, 140);
  if (business_name.length < 2) {
    return { ok: false, error: "Business Name is required (at least 2 characters)." };
  }

  const mobile = normalizeIndianMobile(String(raw.mobile || ""));
  if (!mobile) {
    return {
      ok: false,
      error: "Please enter a valid 10-digit Indian mobile number (starting with 6–9).",
    };
  }

  const email = String(raw.email || "").trim().toLowerCase().slice(0, 160);
  if (!options.isEdit || email) {
    if (!EMAIL_RE.test(email)) {
      return { ok: false, error: "Please enter a valid Seller email address." };
    }
  }

  const address = String(raw.address || "").trim().slice(0, 400);
  if (address.length < 5) {
    return { ok: false, error: "Business Address is required (at least 5 characters)." };
  }

  const state = String(raw.state || "Andhra Pradesh").trim().slice(0, 80);
  if (!state) {
    return { ok: false, error: "State is required." };
  }

  const district = String(raw.district || "").trim().slice(0, 80);
  if (!district) {
    return { ok: false, error: "District is required." };
  }

  const pincode = String(raw.pincode || "").trim();
  if (!PINCODE_RE.test(pincode)) {
    return { ok: false, error: "Please enter a valid 6-digit Indian PIN code." };
  }

  const business_category = String(raw.business_category || raw.food_type || "")
    .trim()
    .slice(0, 120);
  if (!business_category) {
    return { ok: false, error: "Business Category is required." };
  }

  const food_type = String(raw.food_type || business_category).trim().slice(0, 120);
  const description = String(raw.description || "").trim().slice(0, 800);

  const gstRaw = String(raw.gst_number || "").trim().toUpperCase();
  if (gstRaw && !GSTIN_RE.test(gstRaw)) {
    return {
      ok: false,
      error: "GST Number must be a valid 15-character GSTIN (or leave blank if not applicable).",
    };
  }

  const fssaiRaw = String(raw.fssai_number || "").replace(/\s+/g, "").trim();
  if (fssaiRaw && !/^[0-9]{14}$/.test(fssaiRaw)) {
    return {
      ok: false,
      error: "FSSAI Licence Number must be 14 digits (or leave blank if not applicable).",
    };
  }

  const shop_licence_number = String(raw.shop_licence_number || "").trim().slice(0, 80) || null;

  const aadhaar_masked_ref = maskSensitiveId(
    typeof raw.aadhaar_reference === "string" ? raw.aadhaar_reference : null,
    "aadhaar"
  );
  const pan_masked_ref = maskSensitiveId(
    typeof raw.pan_reference === "string" ? raw.pan_reference : null,
    "pan"
  );

  const rawAadhaarStatus = String(raw.aadhaar_status || "not_uploaded").trim() as KycVerificationChoice;
  const rawPanStatus = String(raw.pan_status || "not_uploaded").trim() as KycVerificationChoice;

  const aadhaar_status: KycVerificationChoice = VALID_KYC_STATUSES.has(rawAadhaarStatus)
    ? rawAadhaarStatus
    : "not_uploaded";
  const pan_status: KycVerificationChoice = VALID_KYC_STATUSES.has(rawPanStatus)
    ? rawPanStatus
    : "not_uploaded";

  // Mutually exclusive Pricing Model (Model A: commission | Model B: admin_final_price)
  const rawPricingModel = String(raw.pricing_model || "commission").trim();
  if (rawPricingModel !== "commission" && rawPricingModel !== "admin_final_price") {
    return {
      ok: false,
      error: "Pricing Model must be either Commission (Model A) or Agreed Seller Payout (Model B).",
    };
  }
  const pricing_model: SellerPricingModel = rawPricingModel;

  let commission_rate_pct: number | null = null;
  if (
    raw.commission_rate_pct !== undefined &&
    raw.commission_rate_pct !== null &&
    String(raw.commission_rate_pct).trim() !== ""
  ) {
    const parsedRate = Number(raw.commission_rate_pct);
    if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 60) {
      return {
        ok: false,
        error: "Commission percentage must be between 0% and 60%.",
      };
    }
    commission_rate_pct = Math.round(parsedRate * 100) / 100;
  }

  const commission_agreement_notes =
    String(raw.commission_agreement_notes || "").trim().slice(0, 500) || null;
  const payout_agreement_notes =
    String(raw.payout_agreement_notes || "").trim().slice(0, 500) || null;
  const admin_notes = String(raw.admin_notes || "").trim().slice(0, 800) || null;

  // Optional Restricted Bank Details (if any field is provided, validate all mandatory bank fields)
  const bankHolder = String(raw.bank_account_holder || "").trim().slice(0, 120);
  const bankName = String(raw.bank_name || "").trim().slice(0, 120);
  const bankIfsc = String(raw.bank_ifsc || "").trim().toUpperCase();
  const bankAccountRaw = String(raw.bank_account_number || "").trim();
  const bankUpi = String(raw.bank_upi_id || "").trim().slice(0, 100) || null;
  const bankAccountType = raw.bank_account_type === "savings" ? "savings" : "current";

  const hasAnyBank = Boolean(bankHolder || bankName || bankIfsc || bankAccountRaw);
  let bank_details: ValidatedBankInput | null = null;

  if (hasAnyBank) {
    if (!bankHolder || !bankName || !bankIfsc || !bankAccountRaw) {
      return {
        ok: false,
        error:
          "To save Seller bank details, provide Account Holder Name, Bank Name, IFSC Code, and Account Number together.",
      };
    }
    if (!IFSC_RE.test(bankIfsc)) {
      return {
        ok: false,
        error: "Invalid IFSC code format (expected 11 characters, e.g., SBIN0001234).",
      };
    }
    const masked = maskBankAccountNumber(bankAccountRaw);
    if (!masked) {
      return {
        ok: false,
        error: "Bank Account Number must be 9 to 18 digits.",
      };
    }
    bank_details = {
      account_holder_name: bankHolder,
      bank_name: bankName,
      ifsc_code: bankIfsc,
      masked_account_number: masked.masked,
      account_last4: masked.last4,
      account_type: bankAccountType,
      upi_id: bankUpi,
    };
  }

  return {
    ok: true,
    data: {
      owner_name,
      mobile,
      email,
      business_name,
      address,
      state,
      district,
      pincode,
      business_category,
      food_type,
      description,
      shop_licence_number,
      gst_number: gstRaw || null,
      fssai_number: fssaiRaw || null,
      aadhaar_masked_ref,
      aadhaar_status,
      pan_masked_ref,
      pan_status,
      pricing_model,
      commission_rate_pct,
      commission_agreement_notes,
      payout_agreement_notes,
      admin_notes,
      bank_details,
      send_invitation: raw.send_invitation !== false,
    },
  };
}
