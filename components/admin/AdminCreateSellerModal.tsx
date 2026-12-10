"use client";

import { useState, type FormEvent } from "react";
import {
  Building2,
  CheckCircle2,
  Landmark,
  Mail,
  ShieldCheck,
  Store,
  UserPlus,
  X,
} from "lucide-react";
import type { AdminPartnerDetail } from "@/components/admin/AdminPartnerApplicationModal";

const INDIAN_STATES = [
  "Andhra Pradesh",
  "Telangana",
  "Tamil Nadu",
  "Karnataka",
  "Kerala",
  "Maharashtra",
  "Gujarat",
  "Delhi",
  "West Bengal",
  "Uttar Pradesh",
  "Rajasthan",
  "Odisha",
  "Madhya Pradesh",
  "Punjab",
  "Haryana",
  "Bihar",
  "Assam",
  "Other",
];

const BUSINESS_CATEGORIES = [
  "Madugula Halwa & Traditional Sweets",
  "Artisanal Sweets & Mithai",
  "Pickles, Powders & Podi",
  "Organic Jaggery & Natural Foods",
  "Dry Fruits & Festive Gift Hampers",
  "Regional Heritage Snacks",
  "Home Foods & Spices",
];

type BankSummary = {
  account_holder_name: string;
  bank_name: string;
  ifsc_code: string;
  masked_account_number: string;
  account_last4: string;
  account_type: string;
  upi_id: string | null;
  verification_status: string;
};

export type EditableSellerPartner = AdminPartnerDetail & {
  seller_code?: string | null;
  pricing_model?: "commission" | "admin_final_price" | string | null;
  onboarding_source?: string | null;
  business_category?: string | null;
  shop_licence_number?: string | null;
  commission_agreement_notes?: string | null;
  payout_agreement_notes?: string | null;
  invite_sent_at?: string | null;
  invite_count?: number | null;
  bankSummary?: BankSummary | null;
};

export default function AdminCreateSellerModal({
  mode,
  initialPartner,
  getToken,
  onClose,
  onCompleted,
}: {
  mode: "create" | "edit";
  initialPartner?: EditableSellerPartner | null;
  getToken: () => Promise<string>;
  onClose: () => void;
  onCompleted: (message: string) => Promise<void>;
}) {
  const isEdit = mode === "edit" && Boolean(initialPartner);

  const [ownerName, setOwnerName] = useState(initialPartner?.owner_name || "");
  const [mobile, setMobile] = useState(initialPartner?.mobile || "");
  const [email, setEmail] = useState(initialPartner?.email || "");
  const [businessName, setBusinessName] = useState(initialPartner?.business_name || "");
  const [address, setAddress] = useState(initialPartner?.address || "");
  const [stateName, setStateName] = useState(initialPartner?.state || "Andhra Pradesh");
  const [district, setDistrict] = useState(initialPartner?.district || "");
  const [pincode, setPincode] = useState(initialPartner?.pincode || "");
  const [businessCategory, setBusinessCategory] = useState(
    initialPartner?.business_category || initialPartner?.food_type || BUSINESS_CATEGORIES[0]
  );
  const [description, setDescription] = useState(initialPartner?.description || "");

  // Compliance & KYC references
  const [aadhaarRef, setAadhaarRef] = useState("");
  const [aadhaarStatus, setAadhaarStatus] = useState("not_uploaded");
  const [panRef, setPanRef] = useState("");
  const [panStatus, setPanStatus] = useState("not_uploaded");
  const [shopLicence, setShopLicence] = useState(initialPartner?.shop_licence_number || "");
  const [gstNumber, setGstNumber] = useState(initialPartner?.gst_number || "");
  const [fssaiNumber, setFssaiNumber] = useState(initialPartner?.fssai_number || "");

  // Pricing Model & Agreements
  const [pricingModel, setPricingModel] = useState<"commission" | "admin_final_price">(
    initialPartner?.pricing_model === "admin_final_price" ? "admin_final_price" : "commission"
  );
  const [commissionRatePct, setCommissionRatePct] = useState(
    initialPartner?.commission_rate_pct != null ? String(initialPartner.commission_rate_pct) : ""
  );
  const [commissionAgreement, setCommissionAgreement] = useState(
    initialPartner?.commission_agreement_notes || ""
  );
  const [payoutAgreement, setPayoutAgreement] = useState(
    initialPartner?.payout_agreement_notes || ""
  );

  // Restricted Bank Details (only entered when adding/updating)
  const [bankHolder, setBankHolder] = useState(
    initialPartner?.bankSummary?.account_holder_name || ""
  );
  const [bankName, setBankName] = useState(initialPartner?.bankSummary?.bank_name || "");
  const [bankIfsc, setBankIfsc] = useState(initialPartner?.bankSummary?.ifsc_code || "");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankAccountType, setBankAccountType] = useState<"current" | "savings">(
    initialPartner?.bankSummary?.account_type === "savings" ? "savings" : "current"
  );
  const [bankUpi, setBankUpi] = useState(initialPartner?.bankSummary?.upi_id || "");

  const [adminNotes, setAdminNotes] = useState(initialPartner?.admin_notes || "");
  const [sendInvitation, setSendInvitation] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");

    try {
      const token = await getToken();
      const payload: Record<string, unknown> = {
        ...(isEdit ? { target: "edit_seller", partner_id: initialPartner?.id } : {}),
        owner_name: ownerName,
        mobile,
        email,
        business_name: businessName,
        address,
        state: stateName,
        district,
        pincode,
        business_category: businessCategory,
        food_type: businessCategory,
        description,
        shop_licence_number: shopLicence,
        gst_number: gstNumber,
        fssai_number: fssaiNumber,
        aadhaar_reference: aadhaarRef,
        aadhaar_status: aadhaarStatus,
        pan_reference: panRef,
        pan_status: panStatus,
        pricing_model: pricingModel,
        commission_rate_pct: commissionRatePct.trim() === "" ? null : Number(commissionRatePct),
        commission_agreement_notes: commissionAgreement,
        payout_agreement_notes: payoutAgreement,
        admin_notes: adminNotes,
        send_invitation: sendInvitation,
      };

      // Only send bank details if Admin entered a new account number
      if (bankAccountNumber.trim()) {
        payload.bank_account_holder = bankHolder;
        payload.bank_name = bankName;
        payload.bank_ifsc = bankIfsc;
        payload.bank_account_number = bankAccountNumber;
        payload.bank_account_type = bankAccountType;
        payload.bank_upi_id = bankUpi;
      }

      const res = await fetch("/api/admin/partners", {
        method: isEdit ? "PATCH" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not save Seller account.");
      }

      const statusMsg =
        json.message ||
        (isEdit
          ? `Updated Seller "${businessName}".`
          : `Created Seller "${businessName}" (${json.sellerCode || ""}).`);
      await onCompleted(
        json.warning ? `${statusMsg} Note: ${json.warning}` : statusMsg
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save Seller account.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? "Edit Seller Account" : "Create Seller Account"}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-emerald-900/30 bg-[#fdfbf6] shadow-2xl dark:border-emerald-800/70 dark:bg-[#0b1b14]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 bg-[#064531] px-5 py-4 text-white dark:border-emerald-900/70">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f4bd45]/20 text-[#f4bd45]">
              {isEdit ? <Store className="h-5 w-5" /> : <UserPlus className="h-5 w-5" />}
            </span>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#f4bd45]">
                SWAMY FOODS · Seller Onboarding
              </p>
              <h2 className="swamy-serif text-lg font-black">
                {isEdit
                  ? `Edit Seller — ${initialPartner?.business_name}`
                  : "Create Seller Account (Admin-Assisted Onboarding)"}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-white/80 hover:bg-white/10 hover:text-white"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Security Notice */}
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/90 p-3 text-xs text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-100">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-[#f4bd45]" />
            <div>
              <p className="font-bold">Secure Onboarding Safeguards Active</p>
              <p className="mt-0.5 text-[11px] opacity-90">
                A unique Seller ID (<code className="font-mono">SF-SLR-*</code>) is generated server-side.
                Existing Customers are upgraded cleanly without duplicate accounts, Admin roles are never overwritten,
                and permanent passwords are never shown to Admin — the Seller sets their own password via secure invite link.
              </p>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
              {error}
            </div>
          )}

          {/* Section 1: Identity & Business */}
          <section className="rounded-xl border border-stone-200 bg-white p-4 dark:border-emerald-900/60 dark:bg-[#081510]">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#064531] dark:text-[#f4bd45]">
              <Building2 className="h-4 w-4" />
              1. Seller Identity &amp; Business Details
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Seller / Owner Full Name *
                <input
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="e.g., Srinivas Rao"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Business / Shop Name *
                <input
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="e.g., Sri Lakshmi Madugula Sweets"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Mobile Number (10-digit Indian) *
                <input
                  required
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="9876543210"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Email Address {isEdit ? "(Locked to Login Identity)" : "*"}
                <input
                  type="email"
                  required={!isEdit}
                  disabled={isEdit}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="seller@example.com"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 disabled:opacity-60 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 sm:col-span-2 dark:text-stone-200">
                Business Address *
                <input
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Door No, Street, Main Road, Landmark"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                State *
                <select
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                >
                  {INDIAN_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                  District *
                  <input
                    required
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="Anakapalli"
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                  />
                </label>

                <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                  PIN Code *
                  <input
                    required
                    maxLength={6}
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))}
                    placeholder="531027"
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                  />
                </label>
              </div>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Business Category *
                <select
                  value={businessCategory}
                  onChange={(e) => setBusinessCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                >
                  {BUSINESS_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Short Description
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Specialties, kitchen heritage, years in business"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>
            </div>
          </section>

          {/* Section 2: KYC & Compliance */}
          <section className="rounded-xl border border-stone-200 bg-white p-4 dark:border-emerald-900/60 dark:bg-[#081510]">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#064531] dark:text-[#f4bd45]">
              <ShieldCheck className="h-4 w-4" />
              2. KYC References, Licences &amp; Verification Status
            </h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Aadhaar Last 4 / Masked Ref
                <input
                  value={aadhaarRef}
                  onChange={(e) => setAadhaarRef(e.target.value)}
                  placeholder="Auto-masked (e.g. XXXX-XXXX-1234)"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Aadhaar Verification Status
                <select
                  value={aadhaarStatus}
                  onChange={(e) => setAadhaarStatus(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                >
                  <option value="not_uploaded">Not Uploaded</option>
                  <option value="uploaded">Uploaded</option>
                  <option value="under_review">Under Review</option>
                  <option value="verified">Verified</option>
                  <option value="rejected">Rejected</option>
                </select>
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Shop / Business Licence No.
                <input
                  value={shopLicence}
                  onChange={(e) => setShopLicence(e.target.value)}
                  placeholder="Udyam / Trade Licence No."
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                PAN Reference (Auto-masked)
                <input
                  value={panRef}
                  onChange={(e) => setPanRef(e.target.value.toUpperCase())}
                  placeholder="ABCDE1234F"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                PAN Verification Status
                <select
                  value={panStatus}
                  onChange={(e) => setPanStatus(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                >
                  <option value="not_uploaded">Not Uploaded</option>
                  <option value="uploaded">Uploaded</option>
                  <option value="under_review">Under Review</option>
                  <option value="verified">Verified</option>
                  <option value="rejected">Rejected</option>
                </select>
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                GST Number (Optional, 15 chars)
                <input
                  maxLength={15}
                  value={gstNumber}
                  onChange={(e) => setGstNumber(e.target.value.toUpperCase())}
                  placeholder="37AAAAA0000A1Z5"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 sm:col-span-3 dark:text-stone-200">
                FSSAI Licence Number (Optional, 14 digits)
                <input
                  maxLength={14}
                  value={fssaiNumber}
                  onChange={(e) => setFssaiNumber(e.target.value.replace(/\D/g, ""))}
                  placeholder="10123456789012"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>
            </div>
          </section>

          {/* Section 3: Pricing Model & Agreements */}
          <section className="rounded-xl border border-stone-200 bg-white p-4 dark:border-emerald-900/60 dark:bg-[#081510]">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#064531] dark:text-[#f4bd45]">
              <CheckCircle2 className="h-4 w-4" />
              3. Pricing Model &amp; Commercial Agreements
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Pricing Model (Mutually Exclusive) *
                <select
                  value={pricingModel}
                  onChange={(e) =>
                    setPricingModel(
                      e.target.value === "admin_final_price" ? "admin_final_price" : "commission"
                    )
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                >
                  <option value="commission">
                    Model A — Commission Model (Seller sets selling price; platform deducts commission %)
                  </option>
                  <option value="admin_final_price">
                    Model B — Agreed Seller Payout (Seller submits cost; Admin sets final customer price)
                  </option>
                </select>
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Seller Commission Override % (Optional — Model A)
                <input
                  type="number"
                  min={0}
                  max={60}
                  step="0.5"
                  value={commissionRatePct}
                  onChange={(e) => setCommissionRatePct(e.target.value)}
                  placeholder="Leave blank to use Category / Global default"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Commission Agreement Notes
                <textarea
                  rows={2}
                  value={commissionAgreement}
                  onChange={(e) => setCommissionAgreement(e.target.value)}
                  placeholder="Agreed rate terms, promotional subsidy rules..."
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Seller Payout Agreement Notes
                <textarea
                  rows={2}
                  value={payoutAgreement}
                  onChange={(e) => setPayoutAgreement(e.target.value)}
                  placeholder="Weekly settlement schedule, agreed wholesale base rate..."
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>
            </div>
          </section>

          {/* Section 4: Restricted Bank Details */}
          <section className="rounded-xl border border-amber-200 bg-amber-50/40 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
            <h3 className="mb-1 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-amber-900 dark:text-[#f4bd45]">
              <Landmark className="h-4 w-4" />
              4. Restricted Bank Details (Optional — Masked Storage)
            </h3>
            <p className="mb-3 text-[11px] text-stone-600 dark:text-stone-400">
              {initialPartner?.bankSummary
                ? `Saved bank on file: ${initialPartner.bankSummary.bank_name} (${initialPartner.bankSummary.masked_account_number}, IFSC ${initialPartner.bankSummary.ifsc_code}). Leave Account Number blank to keep unchanged.`
                : "Bank account numbers are masked to last 4 digits and stored in the restricted Admin-only financial table."}
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Account Holder Name
                <input
                  value={bankHolder}
                  onChange={(e) => setBankHolder(e.target.value)}
                  placeholder="As per bank passbook"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Bank Name
                <input
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="e.g., State Bank of India"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                IFSC Code
                <input
                  maxLength={11}
                  value={bankIfsc}
                  onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
                  placeholder="SBIN0001234"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Account Number (9–18 digits)
                <input
                  type="password"
                  autoComplete="off"
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value.replace(/\D/g, ""))}
                  placeholder={isEdit ? "Enter only to replace" : "Enter account number"}
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Account Type
                <select
                  value={bankAccountType}
                  onChange={(e) =>
                    setBankAccountType(e.target.value === "savings" ? "savings" : "current")
                  }
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                >
                  <option value="current">Current Account</option>
                  <option value="savings">Savings Account</option>
                </select>
              </label>

              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                UPI ID (Optional)
                <input
                  value={bankUpi}
                  onChange={(e) => setBankUpi(e.target.value)}
                  placeholder="business@upi"
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
                />
              </label>
            </div>
          </section>

          {/* Section 5: Admin Notes & Invite */}
          <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 dark:border-emerald-900/60 dark:bg-[#081510]">
            <label className="block text-xs font-semibold text-stone-700 dark:text-stone-200">
              Internal Admin Notes
              <textarea
                rows={2}
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder="Onboarding remarks, in-person verification notes..."
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#0d2018]"
              />
            </label>

            {!isEdit && (
              <label className="flex items-center gap-2.5 text-xs font-semibold text-stone-800 dark:text-stone-100">
                <input
                  type="checkbox"
                  checked={sendInvitation}
                  onChange={(e) => setSendInvitation(e.target.checked)}
                  className="h-4 w-4 rounded border-stone-300 text-emerald-700 focus:ring-emerald-600"
                />
                <Mail className="h-3.5 w-3.5 text-emerald-700 dark:text-[#f4bd45]" />
                Send secure account invitation email so the Seller sets their own password
              </label>
            )}
          </div>

          {/* Footer Buttons */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-stone-200 pt-4 dark:border-emerald-900/60">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-bold text-stone-700 hover:bg-stone-50 dark:border-emerald-800 dark:bg-[#081510] dark:text-stone-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#064531] px-5 py-2.5 text-xs font-black text-white shadow-sm hover:bg-[#085c42] disabled:opacity-60 dark:bg-[#f4bd45] dark:text-[#151006]"
            >
              {saving
                ? isEdit
                  ? "Saving Seller..."
                  : "Creating Seller..."
                : isEdit
                  ? "Save Seller Changes"
                  : "Create Seller & Send Invite"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
