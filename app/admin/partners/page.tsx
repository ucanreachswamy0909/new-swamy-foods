"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  Ban,
  CheckCircle2,
  Coins,
  Eye,
  FileCheck2,
  History,
  Mail,
  PackageCheck,
  PackagePlus,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  UserPlus,
  XCircle,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  DEFAULT_COMMISSION_SETTINGS,
  type CommissionSettings,
  type MarketplaceFinancialReport,
} from "@/lib/marketplace-commission";
import AdminCommissionsSettlementsPanel, {
  type CategoryCommissionRow,
  type CommissionHistoryRow,
  type EnhancedPartnerSummary,
  type SettlementRecordRow,
} from "@/components/admin/AdminCommissionsSettlementsPanel";
import AdminPartnerApplicationModal, {
  type AdminPartnerDetail,
} from "@/components/admin/AdminPartnerApplicationModal";
import AdminPartnerActivityPanel from "@/components/admin/AdminPartnerActivityPanel";
import AdminCreateSellerModal, {
  type EditableSellerPartner,
} from "@/components/admin/AdminCreateSellerModal";

type PartnerProductRow = {
  id: string;
  name: string;
  price: number;
  stock: number;
  category: string | null;
  image_url: string | null;
  owner_id: string | null;
  is_active: boolean;
  approval_status: "approved" | "pending_approval" | "rejected" | "suspended";
  approval_notes: string | null;
  commission_rate_pct: number | null;
  created_at: string | null;
};

type TabKey = "partners" | "products" | "settlements" | "activity";
type StatusFilter = "pending" | "approved" | "rejected" | "suspended" | "all";

const PENDING_STATUSES = new Set([
  "pending_approval",
  "application_submitted",
  "documents_under_review",
  "correction_required",
]);

export default function AdminPartnersPage() {
  const [tab, setTab] = useState<TabKey>("partners");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [partners, setPartners] = useState<EditableSellerPartner[]>([]);
  const [partnerProducts, setPartnerProducts] = useState<PartnerProductRow[]>([]);
  const [autoApprovalEnabled, setAutoApprovalEnabled] = useState(false);
  const [togglingApprovalMode, setTogglingApprovalMode] = useState(false);
  const [selectedPartnerId, setSelectedPartnerId] = useState<string | null>(null);
  const [createSellerOpen, setCreateSellerOpen] = useState(false);
  const [editingSeller, setEditingSeller] = useState<EditableSellerPartner | null>(null);
  const [commissionSettings, setCommissionSettings] = useState<CommissionSettings>(
    DEFAULT_COMMISSION_SETTINGS
  );
  const [summaries, setSummaries] = useState<EnhancedPartnerSummary[]>([]);
  const [categoryRules, setCategoryRules] = useState<CategoryCommissionRow[]>([]);
  const [settlementRecords, setSettlementRecords] = useState<SettlementRecordRow[]>([]);
  const [commissionHistory, setCommissionHistory] = useState<CommissionHistoryRow[]>([]);
  const [financialReport, setFinancialReport] =
    useState<MarketplaceFinancialReport | null>(null);
  const [migrationPending, setMigrationPending] = useState(false);
  const [docsMigrationPending, setDocsMigrationPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const getToken = useCallback(async () => {
    const { data, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr || !data.session?.access_token) {
      throw new Error("Admin session expired. Please sign in again.");
    }
    return data.session.access_token;
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const [partnersRes, settlementsRes] = await Promise.all([
        fetch("/api/admin/partners", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }),
        fetch("/api/admin/settlements", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        }),
      ]);
      const pJson = await partnersRes.json().catch(() => null);
      const sJson = await settlementsRes.json().catch(() => null);

      if (!partnersRes.ok || !pJson?.success) {
        throw new Error(pJson?.error || "Unable to load partners.");
      }

      setPartners((pJson.partners || []) as EditableSellerPartner[]);
      setPartnerProducts((pJson.partnerProducts || []) as PartnerProductRow[]);
      setAutoApprovalEnabled(Boolean(pJson.partnerAutoApprovalEnabled));
      setMigrationPending(Boolean(pJson.migrationPending || sJson?.migrationPending));
      setDocsMigrationPending(Boolean(pJson.docsMigrationPending));
      if (sJson?.success && sJson.settings) {
        setCommissionSettings(sJson.settings as CommissionSettings);
      }
      if (sJson?.success) {
        setSummaries((sJson.partnerSummaries || []) as EnhancedPartnerSummary[]);
        setCategoryRules((sJson.categories || []) as CategoryCommissionRow[]);
        setSettlementRecords((sJson.settlements || []) as SettlementRecordRow[]);
        setCommissionHistory((sJson.commissionHistory || []) as CommissionHistoryRow[]);
        setFinancialReport(
          (sJson.financialReport || null) as MarketplaceFinancialReport | null
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load marketplace data.");
    } finally {
      setLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  const toggleApprovalMode = async (enableAuto: boolean) => {
    setTogglingApprovalMode(true);
    setError("");
    setMessage("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/controls", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          control_key: "partner_auto_approval_enabled",
          is_enabled: enableAuto,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to update Partner Approval Mode.");
      }
      setAutoApprovalEnabled(enableAuto);
      setMessage(
        enableAuto
          ? "Partner Approval Mode set to AUTO APPROVAL (complete mandatory KYC docs required; live sales remain gated until manual Admin activation)."
          : "Partner Approval Mode set to MANUAL ADMIN APPROVAL (Recommended). All new applications require Admin review."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch approval mode.");
    } finally {
      setTogglingApprovalMode(false);
    }
  };

  const updatePartner = useCallback(
    async (
      partner: AdminPartnerDetail,
      patch: Record<string, unknown>,
      successText: string
    ) => {
      setBusyId(partner.id);
      setError("");
      setMessage("");
      try {
        const token = await getToken();
        const res = await fetch("/api/admin/partners", {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            target: "partner",
            partner_id: partner.id,
            user_id: partner.user_id,
            ...patch,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || "Partner update failed.");
        }
        setMessage(successText);
        await loadAll();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Partner update failed.");
      } finally {
        setBusyId(null);
      }
    },
    [getToken, loadAll]
  );

  const resendSellerInvite = useCallback(
    async (partner: EditableSellerPartner) => {
      setBusyId(partner.id);
      setError("");
      setMessage("");
      try {
        const token = await getToken();
        const res = await fetch("/api/admin/partners", {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            target: "resend_invite",
            partner_id: partner.id,
            user_id: partner.user_id,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || "Could not resend Seller invitation.");
        }
        setMessage(json.message || `Invitation resent to ${partner.email}.`);
        await loadAll();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not resend Seller invitation.");
      } finally {
        setBusyId(null);
      }
    },
    [getToken, loadAll]
  );

  const updateProductApproval = useCallback(
    async (
      product: PartnerProductRow,
      approvalStatus: "approved" | "rejected" | "suspended",
      notes?: string
    ) => {
      setBusyId(product.id);
      setError("");
      setMessage("");
      try {
        const token = await getToken();
        const res = await fetch("/api/admin/partners", {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            target: "product",
            product_id: product.id,
            approval_status: approvalStatus,
            approval_notes: notes || null,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || "Product approval update failed.");
        }
        setMessage(`"${product.name}" marked as ${approvalStatus}.`);
        await loadAll();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Product update failed.");
      } finally {
        setBusyId(null);
      }
    },
    [getToken, loadAll]
  );

  const counts = useMemo(() => {
    const pending = partners.filter((p) => PENDING_STATUSES.has(p.status)).length;
    const approved = partners.filter((p) => p.status === "approved").length;
    const rejected = partners.filter((p) => p.status === "rejected").length;
    const suspended = partners.filter((p) => p.status === "suspended").length;
    return { pending, approved, rejected, suspended, all: partners.length };
  }, [partners]);

  const filteredPartners = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return partners.filter((p) => {
      if (statusFilter === "pending" && !PENDING_STATUSES.has(p.status)) return false;
      if (statusFilter === "approved" && p.status !== "approved") return false;
      if (statusFilter === "rejected" && p.status !== "rejected") return false;
      if (statusFilter === "suspended" && p.status !== "suspended") return false;
      if (!q) return true;
      return [
        p.seller_code,
        p.business_name,
        p.owner_name,
        p.email,
        p.mobile,
        p.district,
        p.state,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [partners, statusFilter, searchQuery]);

  const selectedPartner = useMemo(
    () => partners.find((p) => p.id === selectedPartnerId) || null,
    [partners, selectedPartnerId]
  );

  const pendingProductCount = partnerProducts.filter(
    (p) => p.approval_status === "pending_approval"
  ).length;

  return (
    <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Header + Approval Mode Switch */}
      <div className="flex flex-col gap-4 rounded-2xl border border-stone-200 bg-white p-5 lg:flex-row lg:items-center lg:justify-between dark:border-emerald-900/70 dark:bg-[#0c1d16]">
        <div>
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.2em] text-amber-700 dark:text-[#f4bd45]">
            <Store className="h-3.5 w-3.5" />
            Business Partner Governance &amp; KYC Vault
          </p>
          <h1 className="swamy-serif mt-1 text-2xl font-black text-[#064531] sm:text-3xl dark:text-[#fff6e3]">
            Partners, KYC Documents, Products &amp; Settlements
          </h1>
          <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
            Review applications, inspect private KYC files via 60s signed previews, request corrections, manage independent partner controls, and track immutable partner activity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Manual vs Auto Approval Switcher */}
          <div className="flex items-center gap-1 rounded-xl border border-stone-200 bg-stone-50 p-1 text-xs dark:border-emerald-900 dark:bg-[#081510]">
            <button
              type="button"
              disabled={togglingApprovalMode}
              onClick={() => void toggleApprovalMode(false)}
              className={`rounded-lg px-3 py-1.5 font-bold transition ${
                !autoApprovalEnabled
                  ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#151006]"
                  : "text-stone-600 hover:text-stone-900 dark:text-stone-400"
              }`}
            >
              Manual Approval
            </button>
            <button
              type="button"
              disabled={togglingApprovalMode}
              onClick={() => void toggleApprovalMode(true)}
              className={`rounded-lg px-3 py-1.5 font-bold transition ${
                autoApprovalEnabled
                  ? "bg-amber-600 text-white"
                  : "text-stone-600 hover:text-stone-900 dark:text-stone-400"
              }`}
            >
              Auto Approval
            </button>
          </div>

          <button
            type="button"
            onClick={() => setCreateSellerOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#064531] px-4 py-2 text-xs font-black text-white shadow-sm hover:bg-[#085c42] dark:bg-[#f4bd45] dark:text-[#151006]"
          >
            <UserPlus className="h-3.5 w-3.5" />
            + Create Seller
          </button>

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs font-bold text-stone-800 hover:bg-stone-50 dark:border-emerald-800 dark:bg-[#081510] dark:text-stone-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Mode Governance Notice */}
      <div className="mt-3 flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-xs text-stone-600 dark:border-emerald-900/70 dark:bg-[#0c1d16] dark:text-stone-300">
        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700 dark:text-[#f4bd45]" />
        <span>
          Active Onboarding Policy:{" "}
          <strong className="text-stone-900 dark:text-white">
            {autoApprovalEnabled
              ? "Auto Approval (Complete mandatory Aadhaar, PAN & Shop Licence required; live customer sales & settlements remain locked until Admin verifies documents)"
              : "Manual Admin Approval (Recommended — every application requires explicit Admin approval)"}
          </strong>
        </span>
      </div>

      {(migrationPending || docsMigrationPending) && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <span>
            Apply <code className="font-mono">database/migrations/20261129_ultimate_admin_kyc_audit_notifications.sql</code> in Supabase SQL Editor to activate private KYC document metadata (<code className="font-mono">sf_partner_documents</code>), immutable activity logs, and unified notifications.
          </span>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
          {error}
        </div>
      )}

      {message && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {message}
        </div>
      )}

      {/* Primary Section Tabs */}
      <div className="mt-5 flex flex-wrap gap-2">
        {(
          [
            {
              key: "partners",
              label: `Partners & KYC (${partners.length})`,
              badge: counts.pending > 0 ? `${counts.pending} pending` : null,
              icon: Store,
            },
            {
              key: "products",
              label: `Partner Products (${partnerProducts.length})`,
              badge: pendingProductCount > 0 ? `${pendingProductCount} pending` : null,
              icon: PackageCheck,
            },
            {
              key: "settlements",
              label: "Commissions & Settlements",
              badge: null,
              icon: Coins,
            },
            {
              key: "activity",
              label: "Partner Activity Timeline",
              badge: null,
              icon: History,
            },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                active
                  ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#151006]"
                  : "border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 dark:border-emerald-900 dark:bg-[#0c1d16] dark:text-stone-200"
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
              {item.badge && (
                <span className="tabular-nums rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-black text-[#171106]">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: PARTNERS & KYC */}
      {tab === "partners" && (
        <div className="mt-5 space-y-4">
          {/* Status Filter Strip + Search */}
          <div className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/70 dark:bg-[#0c1d16]">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "pending", label: `Pending Approvals (${counts.pending})` },
                  { id: "approved", label: `Approved (${counts.approved})` },
                  { id: "rejected", label: `Rejected (${counts.rejected})` },
                  { id: "suspended", label: `Suspended (${counts.suspended})` },
                  { id: "all", label: `All Partners (${counts.all})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    statusFilter === f.id
                      ? "bg-[#064531] text-white dark:bg-[#f4bd45] dark:text-[#151006]"
                      : "text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-white/5"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-stone-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search business, owner, mobile, email..."
                className="w-full rounded-lg border border-stone-300 bg-white py-2 pl-8 pr-3 text-xs outline-none focus:border-emerald-700 dark:border-emerald-900 dark:bg-[#081510]"
              />
            </div>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-xs text-stone-500 dark:border-emerald-900/70 dark:bg-[#0c1d16]">
              Loading Business Partner accounts &amp; KYC checklists...
            </div>
          ) : filteredPartners.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-xs text-stone-500 dark:border-emerald-900/70 dark:bg-[#0c1d16]">
              No Business Partner applications match this filter. New applications submitted at{" "}
              <code className="font-mono">/partner-register</code> appear here automatically.
            </div>
          ) : (
            filteredPartners.map((partner) => {
              const isBusy = busyId === partner.id;
              const kyc = partner.kycSummary;
              return (
                <article
                  key={partner.id}
                  className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-emerald-900/70 dark:bg-[#0c1d16]"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="swamy-serif text-lg font-black text-[#064531] dark:text-[#fff6e3]">
                          {partner.business_name}
                        </h2>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                            partner.status === "approved"
                              ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200"
                              : PENDING_STATUSES.has(partner.status)
                                ? "bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200"
                                : "bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-200"
                          }`}
                        >
                          {partner.status.replace(/_/g, " ")}
                        </span>
                        {partner.seller_code && (
                          <span className="rounded bg-stone-100 px-2 py-0.5 font-mono text-[10px] font-bold text-stone-700 dark:bg-white/10 dark:text-stone-200">
                            {partner.seller_code}
                          </span>
                        )}
                        <span className="rounded bg-amber-100/80 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
                          {partner.pricing_model === "admin_final_price"
                            ? "Model B: Agreed Payout"
                            : "Model A: Commission"}
                        </span>
                        {partner.onboarding_source === "admin_created" && (
                          <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200">
                            Admin-Created
                          </span>
                        )}
                        {partner.is_unfinalized_signup && (
                          <span className="rounded bg-sky-100 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-900 dark:bg-sky-950/60 dark:text-sky-200">
                            {partner.email_confirmed
                              ? "Recovered · Email Confirmed"
                              : "Recovered · Email Unconfirmed"}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-stone-700 dark:text-stone-300">
                        Applicant: <strong>{partner.owner_name}</strong> ·{" "}
                        {partner.email || "No email"} · {partner.mobile || "No mobile"}
                        {partner.bankSummary
                          ? ` · Bank: ${partner.bankSummary.bank_name} (${partner.bankSummary.masked_account_number})`
                          : ""}
                      </p>

                      <p className="text-xs text-stone-500 dark:text-stone-400">
                        {[partner.address, partner.district, partner.state, partner.pincode]
                          .filter(Boolean)
                          .join(", ") || "Location details pending"}
                        {partner.food_type ? ` · ${partner.food_type}` : ""}
                        {partner.created_at
                          ? ` · Created ${new Date(partner.created_at).toLocaleDateString("en-IN")}`
                          : ""}
                      </p>

                      {/* 5-Doc KYC Checklist Summary Bar */}
                      {kyc && (
                        <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 dark:text-emerald-300">
                            <FileCheck2 className="h-3.5 w-3.5" />
                            Mandatory KYC:{" "}
                            <span className="tabular-nums">
                              {kyc.mandatoryUploaded}/{kyc.mandatoryTotal} uploaded
                            </span>{" "}
                            ·{" "}
                            <span className="tabular-nums">
                              {kyc.mandatoryVerified}/{kyc.mandatoryTotal} verified
                            </span>
                          </span>
                          {(partner.documentChecklist || []).map((doc) => (
                            <span
                              key={doc.document_type}
                              className={`text-[11px] font-semibold ${
                                doc.verification_status === "verified"
                                  ? "text-emerald-700 dark:text-emerald-400"
                                  : doc.verification_status === "rejected"
                                    ? "text-rose-700 dark:text-rose-400"
                                    : doc.id
                                      ? "text-amber-700 dark:text-amber-300"
                                      : "text-stone-400"
                              }`}
                            >
                              {doc.label}:{" "}
                              {doc.verification_status === "not_uploaded"
                                ? doc.mandatory
                                  ? "Missing"
                                  : "Optional"
                                : doc.verification_status.replace(/_/g, " ")}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Primary Actions */}
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedPartnerId(partner.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#064531] bg-white px-3.5 py-2 text-xs font-bold text-[#064531] hover:bg-emerald-50 dark:border-[#f4bd45] dark:bg-[#081510] dark:text-[#f4bd45] dark:hover:bg-white/5"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View KYC
                      </button>

                      {!partner.id.includes(":") && (
                        <button
                          type="button"
                          onClick={() => setEditingSeller(partner)}
                          className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-bold text-stone-800 hover:bg-stone-50 dark:border-emerald-800 dark:bg-[#081510] dark:text-stone-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit Seller
                        </button>
                      )}

                      {partner.email && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void resendSellerInvite(partner)}
                          className="inline-flex items-center gap-1 rounded-xl border border-stone-300 bg-white px-3 py-2 text-xs font-bold text-stone-800 hover:bg-stone-50 disabled:opacity-50 dark:border-emerald-800 dark:bg-[#081510] dark:text-stone-100"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          Resend Invite
                        </button>
                      )}

                      {partner.user_id && (
                        <Link
                          href={`/admin/products?seller=${encodeURIComponent(partner.user_id)}`}
                          className="inline-flex items-center gap-1 rounded-xl border border-amber-400/60 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-[#f4bd45]"
                        >
                          <PackagePlus className="h-3.5 w-3.5" />
                          Add Product
                        </Link>
                      )}

                      {partner.status !== "approved" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void updatePartner(
                              partner,
                              {
                                status: "approved",
                                allow_login: true,
                                allow_document_submission: true,
                                allow_product_submission: true,
                              },
                              `${partner.business_name} approved.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-xl bg-[#0a6b49] px-3 py-2 text-xs font-bold text-white hover:bg-[#08553a] disabled:opacity-50"
                        >
                          <BadgeCheck className="h-3.5 w-3.5" />
                          Approve
                        </button>
                      )}

                      {partner.status === "approved" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void updatePartner(
                              partner,
                              { status: "suspended" },
                              `${partner.business_name} suspended.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Suspend
                        </button>
                      )}

                      {PENDING_STATUSES.has(partner.status) && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void updatePartner(
                              partner,
                              { status: "rejected" },
                              `${partner.business_name} rejected.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 5 Independent Per-Partner Controls + Commission Override */}
                  <div className="mt-4 grid gap-2 border-t border-stone-200 pt-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-emerald-900/60">
                    {(
                      [
                        { key: "allow_login", label: "Allow Login" },
                        { key: "allow_document_submission", label: "Allow KYC Docs" },
                        { key: "allow_product_submission", label: "Allow Products" },
                        { key: "allow_product_sales", label: "Allow Live Sales" },
                        { key: "allow_settlements", label: "Allow Settlements" },
                      ] as const
                    ).map((toggle) => {
                      const val =
                        toggle.key === "allow_document_submission"
                          ? partner.allow_document_submission !== false
                          : Boolean(partner[toggle.key]);
                      return (
                        <button
                          key={toggle.key}
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void updatePartner(
                              partner,
                              { [toggle.key]: !val },
                              `${partner.business_name}: ${toggle.label} set to ${!val ? "ON" : "OFF"}.`
                            )
                          }
                          className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                            val
                              ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-200"
                              : "border-stone-200 bg-stone-50 text-stone-600 dark:border-stone-700 dark:bg-stone-900/40 dark:text-stone-400"
                          }`}
                        >
                          <span className="truncate">{toggle.label}</span>
                          <span className="ml-2 font-black">{val ? "ON" : "OFF"}</span>
                        </button>
                      );
                    })}

                    <div className="flex items-center justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs dark:border-emerald-900 dark:bg-[#081510]">
                      <span className="font-semibold text-stone-600 dark:text-stone-300">
                        Comm %:
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        defaultValue={partner.commission_rate_pct ?? ""}
                        placeholder={`${commissionSettings.default_commission_pct}`}
                        onBlur={(e) => {
                          const raw = e.target.value.trim();
                          const nextVal = raw === "" ? null : Number(raw);
                          if (nextVal !== partner.commission_rate_pct) {
                            void updatePartner(
                              partner,
                              { commission_rate_pct: nextVal },
                              `Updated commission override for ${partner.business_name}.`
                            );
                          }
                        }}
                        className="tabular-nums w-16 rounded border border-stone-300 bg-white px-2 py-1 text-xs font-bold dark:border-emerald-800 dark:bg-[#0c1d16]"
                      />
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: PARTNER PRODUCTS APPROVAL QUEUE */}
      {tab === "products" && (
        <div className="mt-6 space-y-3">
          {partnerProducts.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center text-xs text-stone-500 dark:border-emerald-900/70 dark:bg-[#0c1d16]">
              No partner-submitted products awaiting review.
            </div>
          ) : (
            partnerProducts.map((prod) => {
              const isBusy = busyId === prod.id;
              return (
                <div
                  key={prod.id}
                  className="flex flex-col gap-4 rounded-xl border border-stone-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900/70 dark:bg-[#0c1d16]"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-[#064531] dark:text-[#fff6e3]">
                        {prod.name}
                      </h3>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                          prod.approval_status === "approved"
                            ? "bg-emerald-100 text-emerald-900"
                            : prod.approval_status === "pending_approval"
                              ? "bg-amber-100 text-amber-900"
                              : "bg-rose-100 text-rose-900"
                        }`}
                      >
                        {prod.approval_status.replace(/_/g, " ")}
                      </span>
                    </div>
                    <p className="tabular-nums mt-1 text-xs text-stone-600 dark:text-stone-300">
                      Category: <strong>{prod.category || "Uncategorized"}</strong> · ₹{prod.price} · Stock: {prod.stock}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {prod.approval_status !== "approved" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void updateProductApproval(prod, "approved")}
                        className="rounded-lg bg-[#0a6b49] px-3 py-2 text-xs font-bold text-white hover:bg-[#08553a] disabled:opacity-50"
                      >
                        Approve &amp; Activate
                      </button>
                    )}
                    {prod.approval_status !== "rejected" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void updateProductApproval(
                            prod,
                            "rejected",
                            "Rejected during Admin quality review"
                          )
                        }
                        className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                      >
                        Reject
                      </button>
                    )}
                    {prod.approval_status === "approved" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void updateProductApproval(prod, "suspended", "Suspended by Admin")
                        }
                        className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                      >
                        Suspend
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: COMMISSIONS & SETTLEMENTS */}
      {tab === "settlements" && (
        <AdminCommissionsSettlementsPanel
          commissionSettings={commissionSettings}
          setCommissionSettings={setCommissionSettings}
          categories={categoryRules}
          summaries={summaries}
          settlements={settlementRecords}
          commissionHistory={commissionHistory}
          financialReport={financialReport}
          getToken={getToken}
          onReload={loadAll}
          onSuccess={(msg) => setMessage(msg)}
          onError={(msg) => setError(msg)}
        />
      )}

      {/* TAB 4: FILTERABLE PARTNER ACTIVITY TIMELINE */}
      {tab === "activity" && (
        <AdminPartnerActivityPanel partners={partners} getToken={getToken} />
      )}

      {/* Full Partner KYC Review Modal */}
      {selectedPartner && (
        <AdminPartnerApplicationModal
          partner={selectedPartner}
          getToken={getToken}
          onClose={() => setSelectedPartnerId(null)}
          onActionComplete={async (msg) => {
            setMessage(msg);
            await loadAll();
          }}
        />
      )}

      {/* Create Seller Modal (Admin-Assisted Onboarding) */}
      {createSellerOpen && (
        <AdminCreateSellerModal
          mode="create"
          getToken={getToken}
          onClose={() => setCreateSellerOpen(false)}
          onCompleted={async (msg) => {
            setMessage(msg);
            await loadAll();
          }}
        />
      )}

      {/* Edit Seller Modal */}
      {editingSeller && (
        <AdminCreateSellerModal
          mode="edit"
          initialPartner={editingSeller}
          getToken={getToken}
          onClose={() => setEditingSeller(null)}
          onCompleted={async (msg) => {
            setMessage(msg);
            await loadAll();
          }}
        />
      )}
    </main>
  );
}
