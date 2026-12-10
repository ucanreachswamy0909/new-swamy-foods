"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, FileText, Lock, ShieldCheck, Trash2, Upload } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import ThemeToggle from "@/components/theme/ThemeToggle";
import {
  SELLER_DATA_PROTECTION_POLICY_CLAUSES,
  SELLER_DATA_PROTECTION_POLICY_VERSION,
} from "@/lib/customer-privacy";

const DRAFT_STORAGE_KEY = "swamy_partner_register_draft_v2";

const foodTypes = [
  "Madugula Halwa & Traditional Sweets",
  "Snacks & Savouries",
  "Premium Dry Fruits",
  "Rare Village Pulses",
  "Andhra Pickles & Regional Pickles",
  "Spices, Masalas & Traditional Podi",
  "Millets, Traditional Rice & Organic Foods",
  "Forest & Tribal Foods",
  "Papad, Vadiyalu & Festival Gift Hampers",
];

type KycSlot = {
  type: "aadhaar_card" | "pan_card" | "shop_licence" | "fssai_licence" | "gst_certificate";
  label: string;
  mandatory: boolean;
  helper: string;
};

const KYC_SLOTS: readonly KycSlot[] = [
  {
    type: "aadhaar_card",
    label: "Aadhaar Card (Masked Aadhaar Recommended)",
    mandatory: true,
    helper: "Mandatory identity proof. PDF, JPG, or PNG up to 5 MB. Stored in private encrypted vault.",
  },
  {
    type: "pan_card",
    label: "PAN Card",
    mandatory: true,
    helper: "Mandatory tax identity proof for owner or registered entity (PDF, JPG, or PNG up to 5 MB).",
  },
  {
    type: "shop_licence",
    label: "Shop / Business Registration Licence",
    mandatory: true,
    helper: "Mandatory business proof (Shop & Establishment, Udyam MSME, Trade or Municipal Licence).",
  },
  {
    type: "fssai_licence",
    label: "FSSAI Food Licence",
    mandatory: false,
    helper: "Optional during initial registration. Upload if available.",
  },
  {
    type: "gst_certificate",
    label: "GST Registration Certificate",
    mandatory: false,
    helper: "Optional during initial registration. Do not worry if your business is not GST-registered.",
  },
];

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(["application/pdf", "image/jpeg", "image/png"]);

export default function PartnerRegister() {
  const { dict } = useLanguage();
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [name, setName] = useState("");
  const [business, setBusiness] = useState("");
  const [foodType, setFoodType] = useState(foodTypes[0]);
  const [description, setDescription] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [district, setDistrict] = useState("");
  const [state, setState] = useState("Andhra Pradesh");
  const [pincode, setPincode] = useState("");
  const [fssai, setFssai] = useState("");
  const [gstNumber, setGstNumber] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [kycConsent, setKycConsent] = useState(false);
  const [dataProtectionConsent, setDataProtectionConsent] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<
    Partial<Record<KycSlot["type"], { file: File; previewUrl: string | null }>>
  >({});
  const [uploadedServerDocs, setUploadedServerDocs] = useState<
    Record<string, { filename: string; status: string }>
  >({});
  const [msg, setMsg] = useState("");
  const [isError, setIsError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadStepText, setUploadStepText] = useState("");
  const [signedInToken, setSignedInToken] = useState<string | null>(null);
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);

  // Restore non-sensitive application draft if applicant returned after email confirmation
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const raw = window.sessionStorage.getItem(DRAFT_STORAGE_KEY);
        if (raw) {
          const draft = JSON.parse(raw) as Record<string, string | boolean>;
          if (typeof draft.name === "string") setName(draft.name);
          if (typeof draft.business === "string") setBusiness(draft.business);
          if (typeof draft.foodType === "string") setFoodType(draft.foodType);
          if (typeof draft.description === "string") setDescription(draft.description);
          if (typeof draft.email === "string") setEmail(draft.email);
          if (typeof draft.phone === "string") setPhone(draft.phone);
          if (typeof draft.address === "string") setAddress(draft.address);
          if (typeof draft.district === "string") setDistrict(draft.district);
          if (typeof draft.state === "string") setState(draft.state);
          if (typeof draft.pincode === "string") setPincode(draft.pincode);
          if (typeof draft.fssai === "string") setFssai(draft.fssai);
          if (typeof draft.gstNumber === "string") setGstNumber(draft.gstNumber);
          if (draft.kycConsent === true) setKycConsent(true);
          if (draft.dataProtectionConsent === true) setDataProtectionConsent(true);
        }
      } catch {
        // Ignore storage read issues
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let active = true;
    void fetch("/api/admin/controls?public=1", { cache: "no-store" })
      .then((res) => res.json())
      .then((json) => {
        if (!active || !json?.success || !json.flags) return;
        const enabled =
          json.flags.marketplace_enabled !== false &&
          json.flags.partner_registration_enabled !== false;
        setRegistrationOpen(enabled);
      })
      .catch(() => {});

    const hydrateExistingDocs = async (token: string) => {
      try {
        const res = await fetch("/api/partner/documents", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const json = await res.json().catch(() => null);
        if (!active || !res.ok || !json?.success) return;
        const map: Record<string, { filename: string; status: string }> = {};
        for (const doc of json.documents || []) {
          map[String(doc.document_type)] = {
            filename: String(doc.original_filename || ""),
            status: String(doc.verification_status || "uploaded"),
          };
        }
        setUploadedServerDocs(map);
      } catch {
        // Non-blocking
      }
    };

    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      const session = data.session;
      setSignedInToken(session?.access_token ?? null);
      if (session?.access_token) void hydrateExistingDocs(session.access_token);
      if (session?.user?.email) {
        setSignedInEmail(session.user.email);
        setEmail((prev) => prev || session.user.email || "");
      }
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setSignedInToken(session?.access_token ?? null);
      if (session?.access_token) void hydrateExistingDocs(session.access_token);
      if (session?.user?.email) {
        setSignedInEmail(session.user.email);
        setEmail((prev) => prev || session.user.email || "");
      } else {
        setSignedInEmail(null);
      }
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  function handleSelectFile(docType: KycSlot["type"], file: File | null) {
    if (!file) return;
    if (!ALLOWED_MIME.has(file.type)) {
      setIsError(true);
      setMsg("Unsupported file format. Only PDF, JPG, and PNG documents are accepted.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setIsError(true);
      setMsg("File exceeds 5 MB limit. Please compress or scan a smaller copy.");
      return;
    }
    setIsError(false);
    setMsg("");
    setSelectedFiles((prev) => {
      const old = prev[docType];
      if (old?.previewUrl) URL.revokeObjectURL(old.previewUrl);
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      return { ...prev, [docType]: { file, previewUrl } };
    });
  }

  function removeSelectedFile(docType: KycSlot["type"]) {
    setSelectedFiles((prev) => {
      const copy = { ...prev };
      if (copy[docType]?.previewUrl) URL.revokeObjectURL(copy[docType]!.previewUrl!);
      delete copy[docType];
      return copy;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!registrationOpen || busy) return;

    // Validate mandatory KYC documents + consent before signup
    const missingMandatory = KYC_SLOTS.filter(
      (slot) =>
        slot.mandatory && !selectedFiles[slot.type]?.file && !uploadedServerDocs[slot.type]
    );
    if (missingMandatory.length > 0) {
      setIsError(true);
      setMsg(
        `Please attach all mandatory KYC documents: ${missingMandatory
          .map((s) => s.label.split(" (")[0])
          .join(", ")}. (FSSAI & GST are optional.)`
      );
      return;
    }

    if (!kycConsent) {
      setIsError(true);
      setMsg("Please accept the KYC verification and privacy consent checkbox to proceed.");
      return;
    }

    if (!dataProtectionConsent) {
      setIsError(true);
      setMsg(
        `Please accept the SWAMY FOODS Seller Customer Data Protection & Anti-Solicitation Agreement (${SELLER_DATA_PROTECTION_POLICY_VERSION}) to proceed.`
      );
      return;
    }

    setBusy(true);
    setMsg("");
    setIsError(false);
    setUploadStepText("Verifying account session...");

    let accessToken = signedInToken;
    if (!accessToken) {
      const { data: currentSession } = await supabase.auth.getSession();
      accessToken = currentSession.session?.access_token ?? null;
    }

    if (!accessToken) {
      // Save non-sensitive form fields so returning after email confirmation preserves progress
      try {
        window.sessionStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            name,
            business,
            foodType,
            description,
            email: email.trim(),
            phone,
            address,
            district,
            state,
            pincode,
            fssai,
            gstNumber,
            kycConsent,
            dataProtectionConsent,
          })
        );
      } catch {
        // Non-blocking
      }

      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: name,
            business_name: business,
            phone,
            account_type: "business_partner",
            partner_food_type: foodType,
            product_description: description,
            address,
            district,
            city: district,
            state,
            pincode,
            fssai_status_or_number: fssai,
            gst_number: gstNumber,
            partner_application_status: "pending_approval",
          },
          emailRedirectTo: `${window.location.origin}/partner-register`,
        },
      });

      if (error) {
        setBusy(false);
        setUploadStepText("");
        setIsError(true);
        setMsg(error.message);
        return;
      }

      accessToken = data.session?.access_token ?? null;
      if (!accessToken) {
        const { data: refreshed } = await supabase.auth.getSession();
        accessToken = refreshed.session?.access_token ?? null;
      }

      if (!accessToken) {
        setBusy(false);
        setUploadStepText("");
        setIsError(false);
        setMsg(
          "Account created! Your application details have been recorded for Admin visibility. Please click the verification link sent to your email inbox, then return here to upload your private KYC documents and finalize submission."
        );
        return;
      }
    }

    // Upload all selected KYC files to private encrypted bucket via /api/partner/documents
    const filesToUpload = KYC_SLOTS.filter((slot) => Boolean(selectedFiles[slot.type]?.file));
    for (let i = 0; i < filesToUpload.length; i++) {
      const slot = filesToUpload[i];
      const item = selectedFiles[slot.type];
      if (!item?.file) continue;
      setUploadStepText(
        `Uploading private KYC document (${i + 1}/${filesToUpload.length}): ${slot.label.split(" (")[0]}...`
      );
      const fd = new FormData();
      fd.append("document_type", slot.type);
      fd.append("file", item.file);

      const upRes = await fetch("/api/partner/documents", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: fd,
      }).catch(() => null);

      const upJson = upRes ? await upRes.json().catch(() => null) : null;
      if (!upRes || !upRes.ok || !upJson?.success) {
        setBusy(false);
        setUploadStepText("");
        setIsError(true);
        setMsg(
          upJson?.error ||
            `Failed to upload ${slot.label.split(" (")[0]}. Please check the file and try again.`
        );
        return;
      }

      setUploadedServerDocs((prev) => ({
        ...prev,
        [slot.type]: { filename: item.file.name, status: "uploaded" },
      }));
    }

    // Submit structured partner onboarding application
    setUploadStepText("Submitting Business Partner application...");
    const apiRes = await fetch("/api/partner/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        business_name: business,
        owner_name: name,
        mobile: phone,
        email: (signedInEmail || email).trim(),
        address,
        state,
        district,
        pincode,
        food_type: foodType,
        description,
        fssai,
        gst_number: gstNumber,
        kyc_consent_accepted: kycConsent,
        data_protection_accepted: dataProtectionConsent,
        data_protection_policy_version: SELLER_DATA_PROTECTION_POLICY_VERSION,
        require_kyc_documents: true,
      }),
    }).catch(() => null);

    const apiJson = apiRes ? await apiRes.json().catch(() => null) : null;
    setBusy(false);
    setUploadStepText("");

    if (!apiRes) {
      setIsError(true);
      setMsg("Network error while submitting your partner application. Please try again.");
      return;
    }

    if (!apiRes.ok) {
      setIsError(true);
      setMsg(apiJson?.error || "Could not submit partner onboarding record.");
      return;
    }

    try {
      window.sessionStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Non-blocking
    }
    setMsg(apiJson?.message || dict.partner.pendingApprovalNote);
  }

  return (
    <main className="min-h-screen overflow-x-clip bg-[#f7f7f5] text-slate-900 dark:bg-[#071510] dark:text-[#f2efe8]">
      <header className="border-b border-stone-200 bg-white dark:border-[#1f4234] dark:bg-[#0a1e17]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-3 gap-y-2.5 px-4 py-3.5 sm:px-5 sm:py-4 md:px-8">
          <Link href="/" className="min-w-0 max-w-full leading-tight" aria-label={dict.common.brandFull}>
            <span className="block truncate text-lg font-black tracking-tight text-emerald-950 sm:text-xl md:text-2xl dark:text-[#fff3dc]">
              {dict.common.brandSubName}
            </span>
            <span className="mt-1 block break-words text-[10px] font-semibold uppercase tracking-[.14em] text-stone-500 sm:tracking-[.24em] dark:text-[#f4bd45]">
              {dict.common.brandName} · {dict.auth.forBusinessPartners}
            </span>
          </Link>
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            <ThemeToggle />
            <LanguageSelector variant="compact" />
            <Link
              href="/partner-login"
              className="whitespace-nowrap rounded-xl border border-stone-300 px-3 py-1.5 text-xs font-bold transition hover:bg-stone-50 sm:px-4 sm:py-2 sm:text-sm dark:border-[#2a5945] dark:hover:bg-white/10"
            >
              {dict.auth.partnerLogin}
            </Link>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden bg-[#123c2e] text-white">
        <div className="relative mx-auto grid max-w-6xl gap-8 px-5 py-10 md:grid-cols-[1.15fr_.85fr] md:items-center md:px-8 md:py-14">
          <div className="max-w-2xl">
            <p className="inline-flex rounded-md border border-white/25 bg-white/10 px-3 py-1 text-xs font-bold uppercase tracking-[.18em] text-amber-100">
              {dict.auth.forBusinessPartners}
            </p>
            <h1 className="swamy-serif mt-4 text-3xl font-black leading-tight md:text-5xl">
              {dict.auth.partnerRegisterHeading}
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-6 text-white/85 md:text-base">
              {dict.auth.partnerRegisterSubtitle}
            </p>
          </div>
          <div className="rounded-2xl border border-white/15 bg-white/10 p-5 backdrop-blur-sm">
            <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[.18em] text-amber-200">
              <Lock className="h-3.5 w-3.5" />
              Private Encrypted KYC Onboarding
            </p>
            <h2 className="swamy-serif mt-2 text-xl font-extrabold">
              Mandatory vs Optional Documents
            </h2>
            <ul className="mt-2.5 space-y-1.5 text-xs leading-5 text-white/85">
              <li>• <strong>Mandatory:</strong> Aadhaar Card (Masked recommended), PAN Card, Shop / Business Registration Licence.</li>
              <li>• <strong>Optional:</strong> FSSAI Food Licence &amp; GST Certificate — never block your application.</li>
              <li>• Uploaded files are stored strictly in a private bucket accessible only to you and verified Admins.</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="relative mx-auto -mt-2 max-w-6xl px-4 pb-14 md:-mt-6 md:px-8">
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_310px]">
          <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm md:p-8 dark:border-[#1f4234] dark:bg-[#0d221a]">
            {!registrationOpen ? (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100">
                <h2 className="swamy-serif text-xl font-black">
                  Partner Registration Temporarily Paused
                </h2>
                <p className="mt-2 text-sm leading-6">
                  New Business Partner applications are currently paused by the SWAMY FOODS administrator.
                </p>
              </div>
            ) : (
              <>
                <div className="border-b border-stone-200 pb-4 dark:border-[#1c3d2f]">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-[#f4bd45]">
                    Business Partner Onboarding &amp; KYC
                  </p>
                  <h2 className="swamy-serif mt-1 text-2xl font-black">
                    Apply to Join SWAMY FOODS India Heritage Marketplace
                  </h2>
                </div>

                <form onSubmit={submit} className="mt-6 grid gap-5 md:grid-cols-2">
                  <label className="text-sm font-bold">
                    Applicant Full Name *
                    <input
                      required
                      autoComplete="name"
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="Full name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Business / Shop Name *
                    <input
                      required
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="Your food business or shop name"
                      value={business}
                      onChange={(e) => setBusiness(e.target.value)}
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Food Product Category *
                    <select
                      required
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      value={foodType}
                      onChange={(e) => setFoodType(e.target.value)}
                    >
                      {foodTypes.map((type) => (
                        <option key={type}>{type}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-bold">
                    Mobile Number *
                    <input
                      required
                      type="tel"
                      inputMode="tel"
                      pattern="[+]?[0-9\s-]{10,16}"
                      autoComplete="tel"
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="10-digit mobile number"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </label>
                  <label className="text-sm font-bold">
                    Business Email *
                    <input
                      required
                      type="email"
                      autoComplete="email"
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="business@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>
                  <label className="text-sm font-bold">
                    State *
                    <select
                      required
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      value={state}
                      onChange={(e) => setState(e.target.value)}
                    >
                      <option>Andhra Pradesh</option>
                      <option>Telangana</option>
                      <option>Karnataka</option>
                      <option>Tamil Nadu</option>
                      <option>Kerala</option>
                      <option>Maharashtra</option>
                      <option>Gujarat</option>
                      <option>Rajasthan</option>
                      <option>Other Indian State</option>
                    </select>
                  </label>
                  <label className="text-sm font-bold">
                    District / Town *
                    <input
                      required
                      autoComplete="address-level2"
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="District or town"
                      value={district}
                      onChange={(e) => setDistrict(e.target.value)}
                    />
                  </label>
                  <label className="text-sm font-bold">
                    6-Digit PIN Code *
                    <input
                      required
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      autoComplete="postal-code"
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="e.g. 531027"
                      value={pincode}
                      onChange={(e) => setPincode(e.target.value)}
                    />
                  </label>
                  <label className="text-sm font-bold md:col-span-2">
                    Complete Business Address *
                    <input
                      required
                      autoComplete="street-address"
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="Shop/Door No., street address, landmark, village/city"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                    />
                  </label>
                  <label className="text-sm font-bold md:col-span-2">
                    Business Description &amp; Heritage Products
                    <textarea
                      rows={3}
                      maxLength={1000}
                      className="mt-1.5 w-full resize-y rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="Describe your food products, traditional recipes, ingredients, and packaging..."
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </label>

                  {/* Optional Licence Numbers */}
                  <label className="text-sm font-bold">
                    FSSAI Licence Number <span className="font-normal text-stone-500">(Optional)</span>
                    <input
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="14-digit FSSAI number (if available)"
                      value={fssai}
                      onChange={(e) => setFssai(e.target.value)}
                    />
                  </label>
                  <label className="text-sm font-bold">
                    GSTIN Number <span className="font-normal text-stone-500">(Optional)</span>
                    <input
                      className="mt-1.5 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 font-normal uppercase outline-none focus:border-emerald-700 dark:border-[#244e3c] dark:bg-[#081a13]"
                      placeholder="15-character GSTIN (if registered)"
                      value={gstNumber}
                      onChange={(e) => setGstNumber(e.target.value)}
                    />
                  </label>

                  {/* KYC Document Upload Cards */}
                  <div className="space-y-3 rounded-2xl border border-stone-200 bg-stone-50/70 p-4 md:col-span-2 dark:border-[#244e3c] dark:bg-[#081812]">
                    <div>
                      <h3 className="flex items-center gap-1.5 text-sm font-black text-[#064531] dark:text-[#fff3dc]">
                        <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-[#f4bd45]" />
                        KYC Verification Documents (PDF, JPG, PNG · Max 5 MB each)
                      </h3>
                      <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
                        Aadhaar, PAN, and Shop/Business Licence are mandatory. FSSAI and GST are optional and will not block your registration.
                      </p>
                    </div>

                    <div className="space-y-2.5">
                      {KYC_SLOTS.map((slot) => {
                        const chosen = selectedFiles[slot.type];
                        const existing = uploadedServerDocs[slot.type];
                        return (
                          <div
                            key={slot.type}
                            className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-[#1f4234] dark:bg-[#0d221a]"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <FileText className="h-4 w-4 shrink-0 text-emerald-800 dark:text-[#f4bd45]" />
                                <span className="text-xs font-bold text-stone-900 dark:text-white">
                                  {slot.label}
                                </span>
                                <span
                                  className={`text-[10px] font-extrabold uppercase tracking-wider ${
                                    slot.mandatory
                                      ? "text-amber-700 dark:text-[#f4bd45]"
                                      : "text-stone-500 dark:text-stone-400"
                                  }`}
                                >
                                  {slot.mandatory ? "Mandatory" : "Optional"}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400">
                                {slot.helper}
                              </p>
                              {chosen ? (
                                <div className="mt-2 flex items-center gap-2 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">
                                    Ready: {chosen.file.name} ({(chosen.file.size / 1024).toFixed(0)} KB)
                                  </span>
                                </div>
                              ) : existing ? (
                                <div className="mt-2 flex items-center gap-2 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">
                                    Uploaded securely: {existing.filename} ({existing.status})
                                  </span>
                                </div>
                              ) : null}
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              {chosen?.previewUrl && (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={chosen.previewUrl}
                                  alt={slot.label}
                                  className="h-10 w-10 rounded-lg border border-stone-200 object-cover"
                                />
                              )}
                              {chosen && (
                                <button
                                  type="button"
                                  onClick={() => removeSelectedFile(slot.type)}
                                  aria-label={`Remove ${slot.label}`}
                                  className="rounded-lg border border-rose-200 p-2 text-rose-700 hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#064531] px-3 py-2 text-xs font-bold text-white hover:bg-[#085c42] dark:bg-[#f4bd45] dark:text-[#151006]">
                                <Upload className="h-3.5 w-3.5" />
                                {chosen || existing ? "Replace" : "Choose File"}
                                <input
                                  type="file"
                                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                                  className="sr-only"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0] || null;
                                    e.target.value = "";
                                    handleSelectFile(slot.type, f);
                                  }}
                                />
                              </label>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <label className="flex items-start gap-2.5 pt-2 text-xs leading-5 text-stone-700 dark:text-stone-300">
                      <input
                        type="checkbox"
                        checked={kycConsent}
                        onChange={(e) => setKycConsent(e.target.checked)}
                        className="mt-1 h-4 w-4 accent-[#064531]"
                      />
                      <span>
                        I consent to SWAMY FOODS securely storing and verifying my submitted KYC documents strictly for Business Partner compliance, fraud prevention, and marketplace onboarding. I understand Masked Aadhaar is recommended and my files are never shared publicly. *
                      </span>
                    </label>

                    <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs dark:border-emerald-800/60 dark:bg-emerald-950/25">
                      <p className="font-bold text-[#064531] dark:text-[#fff3dc]">
                        Seller Customer Data Protection &amp; Anti-Solicitation Agreement ({SELLER_DATA_PROTECTION_POLICY_VERSION})
                      </p>
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-5 text-stone-700 dark:text-stone-300">
                        {SELLER_DATA_PROTECTION_POLICY_CLAUSES.map((clause, idx) => (
                          <li key={idx}>{clause}</li>
                        ))}
                      </ul>
                      <label className="mt-3 flex items-start gap-2.5 text-xs font-semibold leading-5 text-stone-800 dark:text-stone-200">
                        <input
                          type="checkbox"
                          checked={dataProtectionConsent}
                          onChange={(e) => setDataProtectionConsent(e.target.checked)}
                          className="mt-1 h-4 w-4 accent-[#064531]"
                        />
                        <span>
                          I have read and accept the SWAMY FOODS Seller Customer Data Protection &amp; Anti-Solicitation Agreement ({SELLER_DATA_PROTECTION_POLICY_VERSION}). I understand acceptance timestamp and version are recorded for compliance. *
                        </span>
                      </label>
                    </div>
                  </div>

                  {!signedInToken ? (
                    <label className="text-sm font-bold md:col-span-2">
                      Account Password *
                      <div className="mt-1.5 flex overflow-hidden rounded-xl border border-stone-300 focus-within:border-emerald-700 dark:border-[#244e3c]">
                        <input
                          required
                          minLength={8}
                          autoComplete="new-password"
                          type={showPassword ? "text" : "password"}
                          className="w-full bg-white px-4 py-3 font-normal outline-none dark:bg-[#081a13]"
                          placeholder="Minimum 8 characters"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="min-w-20 px-3 text-sm font-bold text-emerald-900 hover:bg-emerald-50 dark:text-[#f4bd45] dark:hover:bg-white/10"
                        >
                          {showPassword ? dict.auth.hidePassword : dict.auth.showPassword}
                        </button>
                      </div>
                    </label>
                  ) : (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950 md:col-span-2 dark:border-emerald-800/50 dark:bg-emerald-950/30 dark:text-emerald-100">
                      Signed in as <strong>{signedInEmail || "your verified account"}</strong>. Your Business Partner application and private KYC documents will be securely linked to this account.
                    </div>
                  )}

                  <button
                    disabled={busy}
                    className="rounded-xl bg-[#176b4b] px-5 py-4 font-extrabold text-white shadow-lg transition hover:bg-[#10563b] disabled:opacity-60 md:col-span-2"
                  >
                    {busy ? uploadStepText || dict.auth.pleaseWait : "Submit Partner Application & KYC"} →
                  </button>
                </form>

                {msg && (
                  <p
                    role="status"
                    className={`mt-5 rounded-xl border p-4 text-sm leading-6 ${
                      isError
                        ? "border-red-300 bg-red-50 text-red-900"
                        : "border-emerald-200 bg-emerald-50 text-emerald-950"
                    }`}
                  >
                    {msg}
                  </p>
                )}
              </>
            )}

            <p className="mt-6 text-sm text-stone-600 dark:text-stone-300">
              {dict.auth.alreadyHaveAccount}{" "}
              <Link className="font-bold text-emerald-800 underline dark:text-[#f4bd45]" href="/partner-login">
                {dict.auth.partnerLogin}
              </Link>
            </p>
          </div>

          <aside className="space-y-4 lg:sticky lg:top-6">
            <div className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-[#1f4234] dark:bg-[#0d221a]">
              <h3 className="text-base font-extrabold">Onboarding Steps</h3>
              <ol className="mt-4 space-y-4 text-xs leading-5">
                <li className="flex gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 font-black text-emerald-900">1</span>
                  <span>
                    <b>Business Profile &amp; Private KYC</b>
                    <span className="mt-0.5 block text-stone-600 dark:text-stone-300">
                      Submit business details with Aadhaar, PAN, and Shop Licence (FSSAI/GST optional).
                    </span>
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 font-black text-emerald-900">2</span>
                  <span>
                    <b>Admin Verification</b>
                    <span className="mt-0.5 block text-stone-600 dark:text-stone-300">
                      SWAMY FOODS Admin reviews your documents privately and activates your portal.
                    </span>
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 font-black text-emerald-900">3</span>
                  <span>
                    <b>List Products &amp; Grow Sales</b>
                    <span className="mt-0.5 block text-stone-600 dark:text-stone-300">
                      Submit food heritage products, agree on payout pricing, and fulfill orders nationwide.
                    </span>
                  </span>
                </li>
              </ol>
            </div>
          </aside>
        </div>
      </section>
    </main>
  );
}
