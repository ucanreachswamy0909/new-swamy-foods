"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sun,
  Moon,
  Trash2,
  Truck,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useTheme } from "@/components/theme/ThemeProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import {
  calculateShippingQuote,
  formatWeightGrams,
  normalizePincode,
  normalizePincodeList,
  type PackagingSelection,
  type PaymentType,
  type ServiceabilityMode,
  type ShippingConfig,
  type ShippingRateSlab,
  type ShippingSettings,
  type ShippingZone,
} from "@/lib/shipping";

type RazorpayPublicStatus = {
  configured: boolean;
  mode: "live" | "test" | "unconfigured";
  isProductionEnv: boolean;
  liveKeysConfigured: boolean;
  testKeysConfigured: boolean;
  webhookSecretConfigured: boolean;
  keyPrefix: "rzp_live" | "rzp_test" | null;
  statusMessage: string;
  missingEnvVars: string[];
};

type CourierProviderStatus = {
  provider: string;
  configured: boolean;
  authMethod: "token" | "email_password" | "none";
};

type AdminShippingResponse = ShippingConfig & {
  success?: boolean;
  error?: string;
  verifiedCourierConfigured?: boolean;
  courierProviderStatus?: CourierProviderStatus;
  razorpayStatus?: RazorpayPublicStatus;
};

type ZoneDraft = {
  id?: string;
  code: string;
  name: string;
  description: string;
  prefixesText: string;
  exactPinsText: string;
  estimated_days: string;
  priority: number;
  is_serviceable: boolean;
  is_default: boolean;
  is_active: boolean;
};

type SlabDraft = {
  zone_id: string;
  label: string;
  min_weight_grams: string;
  max_weight_grams: string;
  rate: string;
  additional_per_kg_rate: string;
  is_active: boolean;
};

export default function AdminShippingPage() {
  const { dict } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [busyId, setBusyId] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [configSource, setConfigSource] = useState<"database" | "default_fallback">(
    "default_fallback"
  );
  const [verifiedCourierConfigured, setVerifiedCourierConfigured] =
    useState(false);
  const [courierProviderStatus, setCourierProviderStatus] =
    useState<CourierProviderStatus | null>(null);
  const [razorpayStatus, setRazorpayStatus] =
    useState<RazorpayPublicStatus | null>(null);
  const [testingCourier, setTestingCourier] = useState(false);
  const [courierTestResult, setCourierTestResult] = useState<string>("");

  const [settings, setSettings] = useState<ShippingSettings | null>(null);
  const [serviceablePinsText, setServiceablePinsText] = useState("");
  const [blockedPinsText, setBlockedPinsText] = useState("");

  const [zones, setZones] = useState<ShippingZone[]>([]);
  const [slabs, setSlabs] = useState<ShippingRateSlab[]>([]);

  // Zone edit state
  const [editingZone, setEditingZone] = useState<ZoneDraft | null>(null);
  const [showNewZoneForm, setShowNewZoneForm] = useState(false);
  const [newZone, setNewZone] = useState<ZoneDraft>({
    code: "",
    name: "",
    description: "",
    prefixesText: "",
    exactPinsText: "",
    estimated_days: "3-5 business days",
    priority: 50,
    is_serviceable: true,
    is_default: false,
    is_active: true,
  });

  // New / edited slab state
  const [newSlabForZone, setNewSlabForZone] = useState<string>("");
  const [newSlabDraft, setNewSlabDraft] = useState<SlabDraft>({
    zone_id: "",
    label: "",
    min_weight_grams: "1",
    max_weight_grams: "500",
    rate: "60",
    additional_per_kg_rate: "0",
    is_active: true,
  });

  // Simulator state
  const [simPin, setSimPin] = useState("500001");
  const [simWeight, setSimWeight] = useState("1000");
  const [simSubtotal, setSimSubtotal] = useState("700");
  const [simDiscount, setSimDiscount] = useState("0");
  const [simPackaging, setSimPackaging] =
    useState<PackagingSelection>("standard");
  const [simPaymentType, setSimPaymentType] = useState<PaymentType>("prepaid");
  const [simLengthCm, setSimLengthCm] = useState("");
  const [simBreadthCm, setSimBreadthCm] = useState("");
  const [simHeightCm, setSimHeightCm] = useState("");

  const getToken = async (): Promise<string> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token) return session.access_token;

    const { data: refreshed } = await supabase.auth.refreshSession();
    if (refreshed.session?.access_token) return refreshed.session.access_token;

    throw new Error("Admin login required. Please sign in again.");
  };

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const res = await fetch("/api/admin/shipping", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = (await res.json()) as AdminShippingResponse;

      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to load shipping configuration.");
      }

      setConfigSource(json.source);
      setVerifiedCourierConfigured(Boolean(json.verifiedCourierConfigured));
      setCourierProviderStatus(json.courierProviderStatus || null);
      setRazorpayStatus(json.razorpayStatus || null);
      setSettings(json.settings);
      setServiceablePinsText((json.settings.serviceable_pincodes || []).join(", "));
      setBlockedPinsText((json.settings.blocked_pincodes || []).join(", "));
      setZones(json.zones || []);
      setSlabs(json.slabs || []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load shipping config."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadConfig();
    });
    return () => {
      active = false;
    };
  }, [loadConfig]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings || savingSettings) return;

    setSavingSettings(true);
    setError("");
    setNotice("");

    try {
      const token = await getToken();
      const payload = {
        ...settings,
        serviceable_pincodes: normalizePincodeList(serviceablePinsText),
        blocked_pincodes: normalizePincodeList(blockedPinsText),
      };

      const res = await fetch("/api/admin/shipping", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to save shipping settings.");
      }

      setNotice(
        json.migrationNotice
          ? `${json.message || "Shipping settings saved."} (${json.migrationNotice})`
          : json.message || "Shipping settings saved."
      );
      await loadConfig();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save shipping settings."
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestLiveCourier = async () => {
    if (!settings || testingCourier) return;
    setTestingCourier(true);
    setCourierTestResult("");
    setError("");
    try {
      const token = await getToken();
      const giftExtra =
        simPackaging === "gift"
          ? Number(settings.gift_packaging_extra_grams || 0)
          : 0;
      const totalWeight =
        Math.max(1, Number(simWeight) || 500) +
        Number(settings.packaging_weight_grams || 0) +
        Number(settings.additional_packaging_weight_grams || 0) +
        giftExtra;

      const effL =
        simLengthCm.trim() !== ""
          ? Number(simLengthCm)
          : settings.default_package_length_cm;
      const effB =
        simBreadthCm.trim() !== ""
          ? Number(simBreadthCm)
          : settings.default_package_breadth_cm;
      const effH =
        simHeightCm.trim() !== ""
          ? Number(simHeightCm)
          : settings.default_package_height_cm;

      const res = await fetch("/api/admin/shipping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          entity: "test_courier",
          pickup_pincode: settings.pickup_pincode,
          destination_pincode: simPin.trim() || "500001",
          total_weight_grams: totalWeight,
          cod: simPaymentType === "cod",
          payment_type: simPaymentType,
          declared_value: Math.max(
            1,
            (Number(simSubtotal) || 700) - (Number(simDiscount) || 0)
          ),
          ...(effL && effB && effH
            ? { length_cm: effL, breadth_cm: effB, height_cm: effH }
            : {}),
        }),
      });
      const json = await res.json();

      const out = json.outcome;
      if (out?.status === "ok") {
        const volPart = json.volumetricWeightGrams
          ? ` | Volumetric: ${formatWeightGrams(json.volumetricWeightGrams)}`
          : " | Volumetric: Not configured";
        const codPart =
          simPaymentType === "cod" ? ` + COD ₹${out.codCharges || 0}` : "";
        setCourierTestResult(
          `Shiprocket Live for ${simPin.trim() || "500001"} (${simPaymentType.toUpperCase()}, Actual: ${formatWeightGrams(
            totalWeight
          )}${volPart}, Chargeable: ${formatWeightGrams(
            json.chargeableWeightGrams || totalWeight
          )}): ₹${out.rate}${codPart} via ${out.courierName}${
            out.estimatedDays ? ` (${out.estimatedDays})` : ""
          }.`
        );
      } else {
        setCourierTestResult(
          `Courier test status [${out?.status || "error"}]: ${
            out?.reason || json.error || "No live rate returned."
          }`
        );
      }
    } catch (err) {
      setCourierTestResult(
        err instanceof Error ? err.message : "Courier connection test failed."
      );
    } finally {
      setTestingCourier(false);
    }
  };

  const handleCreateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyId) return;

    setBusyId("create-zone");
    setError("");
    setNotice("");

    try {
      const token = await getToken();
      const res = await fetch("/api/admin/shipping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          entity: "zone",
          code: newZone.code,
          name: newZone.name,
          description: newZone.description,
          pincode_prefixes: normalizePincodeList(newZone.prefixesText),
          exact_pincodes: normalizePincodeList(newZone.exactPinsText),
          estimated_days: newZone.estimated_days,
          priority: Number(newZone.priority),
          is_serviceable: newZone.is_serviceable,
          is_default: newZone.is_default,
          is_active: newZone.is_active,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to create delivery zone.");
      }

      setShowNewZoneForm(false);
      setNewZone({
        code: "",
        name: "",
        description: "",
        prefixesText: "",
        exactPinsText: "",
        estimated_days: "3-5 business days",
        priority: 50,
        is_serviceable: true,
        is_default: false,
        is_active: true,
      });
      setNotice("Delivery zone created.");
      await loadConfig();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to create delivery zone."
      );
    } finally {
      setBusyId("");
    }
  };

  const handleUpdateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingZone?.id || busyId) return;

    setBusyId(`zone-${editingZone.id}`);
    setError("");
    setNotice("");

    try {
      const token = await getToken();
      const res = await fetch("/api/admin/shipping", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          entity: "zone",
          id: editingZone.id,
          name: editingZone.name,
          description: editingZone.description,
          pincode_prefixes: normalizePincodeList(editingZone.prefixesText),
          exact_pincodes: normalizePincodeList(editingZone.exactPinsText),
          estimated_days: editingZone.estimated_days,
          priority: Number(editingZone.priority),
          is_serviceable: editingZone.is_serviceable,
          is_default: editingZone.is_default,
          is_active: editingZone.is_active,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to update zone.");
      }

      setEditingZone(null);
      setNotice("Delivery zone updated.");
      await loadConfig();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update delivery zone."
      );
    } finally {
      setBusyId("");
    }
  };

  const handleDeleteZone = async (zoneId: string) => {
    if (busyId) return;
    setBusyId(`del-zone-${zoneId}`);
    setError("");
    setNotice("");

    try {
      const token = await getToken();
      const res = await fetch("/api/admin/shipping", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ entity: "zone", id: zoneId }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to delete zone.");
      }

      setNotice("Delivery zone removed.");
      await loadConfig();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete zone.");
    } finally {
      setBusyId("");
    }
  };

  const handleCreateSlab = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSlabForZone || busyId) return;

    setBusyId(`create-slab-${newSlabForZone}`);
    setError("");
    setNotice("");

    try {
      const token = await getToken();
      const res = await fetch("/api/admin/shipping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          entity: "slab",
          zone_id: newSlabForZone,
          label: newSlabDraft.label,
          min_weight_grams: Number(newSlabDraft.min_weight_grams),
          max_weight_grams:
            newSlabDraft.max_weight_grams.trim() === ""
              ? null
              : Number(newSlabDraft.max_weight_grams),
          rate: Number(newSlabDraft.rate),
          additional_per_kg_rate: Number(newSlabDraft.additional_per_kg_rate),
          is_active: newSlabDraft.is_active,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to add weight slab.");
      }

      setNewSlabForZone("");
      setNotice("Weight rate slab created.");
      await loadConfig();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create weight slab."
      );
    } finally {
      setBusyId("");
    }
  };

  const handleQuickSaveSlab = async (slab: ShippingRateSlab) => {
    if (busyId) return;
    setBusyId(`slab-${slab.id}`);
    setError("");
    setNotice("");

    try {
      const token = await getToken();
      const res = await fetch("/api/admin/shipping", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          entity: "slab",
          ...slab,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to update weight slab.");
      }

      setNotice(`Saved slab "${slab.label}".`);
      await loadConfig();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update slab.");
    } finally {
      setBusyId("");
    }
  };

  const handleDeleteSlab = async (slabId: string) => {
    if (busyId) return;
    setBusyId(`del-slab-${slabId}`);
    setError("");
    setNotice("");

    try {
      const token = await getToken();
      const res = await fetch("/api/admin/shipping", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ entity: "slab", id: slabId }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Unable to delete weight slab.");
      }

      setNotice("Weight rate slab deleted.");
      await loadConfig();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete slab.");
    } finally {
      setBusyId("");
    }
  };

  // Live rate simulator using current admin configuration
  const simulationQuote = useMemo(() => {
    if (!settings) return null;

    const currentConfig: ShippingConfig = {
      settings: {
        ...settings,
        serviceable_pincodes: normalizePincodeList(serviceablePinsText),
        blocked_pincodes: normalizePincodeList(blockedPinsText),
      },
      zones,
      slabs,
      source: configSource,
    };

    const parsedL = simLengthCm.trim() !== "" ? Number(simLengthCm) : null;
    const parsedB = simBreadthCm.trim() !== "" ? Number(simBreadthCm) : null;
    const parsedH = simHeightCm.trim() !== "" ? Number(simHeightCm) : null;

    return calculateShippingQuote(
      {
        items: [
          {
            id: "sim-item",
            name: "Simulated Product",
            quantity: 1,
            price: Number(simSubtotal) || 0,
            sf_weight_grams: Math.max(1, Number(simWeight) || 500),
            sf_length_cm: parsedL,
            sf_breadth_cm: parsedB,
            sf_height_cm: parsedH,
          },
        ],
        destinationPincode: simPin.trim(),
        packagingType: simPackaging,
        paymentType: simPaymentType,
        subtotal: Math.max(0, Number(simSubtotal) || 0),
        discount: Math.max(0, Number(simDiscount) || 0),
      },
      currentConfig
    );
  }, [
    settings,
    serviceablePinsText,
    blockedPinsText,
    zones,
    slabs,
    configSource,
    simPin,
    simWeight,
    simSubtotal,
    simDiscount,
    simPackaging,
    simPaymentType,
    simLengthCm,
    simBreadthCm,
    simHeightCm,
  ]);

  return (
    <main
      data-theme={theme}
      className="sf-shipping min-h-screen transition-colors duration-300"
    >
      <div className="sf-shell min-h-screen">
        {/* HEADER */}
        <header className="sf-header sticky top-0 z-40 border-b backdrop-blur-xl">
          <div className="mx-auto flex max-w-[1550px] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
            <Link href="/admin" className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300 to-orange-500 text-sm font-black text-emerald-950 shadow-lg">
                SF
              </span>
              <span>
                <span className="block text-sm font-black tracking-[0.18em]">
                  SWAMY FOODS
                </span>
                <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-[0.2em] text-amber-500">
                  Shipping &amp; Delivery Center
                </span>
              </span>
            </Link>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/admin"
                className="sf-secondary-btn rounded-xl px-4 py-2.5 text-xs font-bold"
              >
                ← {dict.admin.backToDashboard}
              </Link>
              <Link
                href="/admin/orders"
                className="sf-secondary-btn rounded-xl px-4 py-2.5 text-xs font-bold"
              >
                {dict.admin.ordersLink}
              </Link>
              <LanguageSelector variant="compact" />
              <button
                type="button"
                onClick={toggleTheme}
                className="sf-theme-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold"
              >
                {theme === "dark" ? (
                  <>
                    <Sun className="h-3.5 w-3.5" /> {dict.common.lightMode}
                  </>
                ) : (
                  <>
                    <Moon className="h-3.5 w-3.5" /> {dict.common.darkMode}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void loadConfig()}
                disabled={loading}
                className="sf-primary-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-black disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                />
                {dict.admin.refresh}
              </button>
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-[1550px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          {/* HERO */}
          <section className="sf-hero rounded-3xl border p-6 sm:p-8">
            <span className="sf-eyebrow inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-[0.2em]">
              <Truck className="h-3.5 w-3.5" />
              Location &amp; Weight-Based Delivery
            </span>
            <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-5xl">
              Shipping <span className="text-emerald-400">Configuration.</span>
            </h1>
            <p className="sf-muted mt-2 max-w-3xl text-sm leading-6">
              Configure pickup PIN code, packaging weights, weight-based courier
              slabs, regional PIN-code zones, free-shipping thresholds, and
              serviceability rules. All checkout totals are revalidated
              server-side using these rates.
            </p>
          </section>

          {/* MIGRATION STATUS BANNER */}
          {!loading && configSource === "default_fallback" && (
            <div className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-sm text-amber-200">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
              <div>
                <p className="font-bold">
                  Using built-in default rate tables (SQL migration not yet run)
                </p>
                <p className="mt-1 text-xs opacity-90">
                  Run{" "}
                  <code className="rounded bg-black/30 px-1.5 py-0.5">
                    database/migrations/20261118_shipping_delivery_charges.sql
                  </code>{" "}
                  in your Supabase SQL Editor to store and customize pickup PIN,
                  zones, weight slabs, and customer addresses in PostgreSQL.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-3 rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4 text-sm font-semibold text-rose-300"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mt-5 flex items-center gap-3 rounded-2xl border border-emerald-400/40 bg-emerald-500/10 p-4 text-sm font-semibold text-emerald-300"
            >
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {loading || !settings ? (
            <div className="sf-panel mt-6 rounded-2xl border p-12 text-center">
              <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-emerald-500/20 border-t-emerald-500" />
              <p className="mt-4 text-sm font-bold">
                Loading shipping configuration...
              </p>
            </div>
          ) : (
            <div className="mt-6 space-y-6">
              {/* PAYMENT & COURIER API READINESS BAR */}
              <section className="sf-panel rounded-2xl border p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="h-5 w-5 text-emerald-400" />
                    <div>
                      <h2 className="text-sm font-black uppercase tracking-wider">
                        Payment Gateway &amp; Live Courier API Status
                      </h2>
                      <p className="sf-muted text-xs">
                        Server-side environment status (secrets are never
                        displayed or sent to the browser).
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleTestLiveCourier()}
                    disabled={testingCourier}
                    className="sf-secondary-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-50"
                  >
                    <Truck className="h-3.5 w-3.5" />
                    {testingCourier
                      ? "Testing Shiprocket..."
                      : "Test Live Courier Quote"}
                  </button>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <div className="sf-subpanel rounded-xl border p-3.5 text-xs">
                    <p className="sf-muted font-bold uppercase tracking-wider text-[10px]">
                      Razorpay Mode
                    </p>
                    <p className="mt-1 text-sm font-black">
                      {razorpayStatus?.mode === "live" ? (
                        <span className="text-emerald-400">
                          LIVE MODE ({razorpayStatus.keyPrefix}...)
                        </span>
                      ) : razorpayStatus?.mode === "test" ? (
                        <span className="text-amber-400">
                          TEST MODE ({razorpayStatus.keyPrefix}...)
                        </span>
                      ) : (
                        <span className="text-rose-400">NOT CONFIGURED</span>
                      )}
                    </p>
                    {razorpayStatus?.statusMessage && (
                      <p
                        className={`mt-1 text-[11px] ${
                          razorpayStatus.configured
                            ? "sf-muted"
                            : "text-rose-400"
                        }`}
                      >
                        {razorpayStatus.statusMessage}
                      </p>
                    )}
                  </div>

                  <div className="sf-subpanel rounded-xl border p-3.5 text-xs">
                    <p className="sf-muted font-bold uppercase tracking-wider text-[10px]">
                      Razorpay Webhook Secret
                    </p>
                    <p className="mt-1 text-sm font-black">
                      {razorpayStatus?.webhookSecretConfigured ? (
                        <span className="text-emerald-400">CONFIGURED</span>
                      ) : (
                        <span className="text-amber-400">MISSING</span>
                      )}
                    </p>
                    <p className="sf-muted mt-1 text-[11px]">
                      Endpoint: <code>/api/razorpay/webhook</code>
                    </p>
                  </div>

                  <div className="sf-subpanel rounded-xl border p-3.5 text-xs">
                    <p className="sf-muted font-bold uppercase tracking-wider text-[10px]">
                      Shiprocket Live Courier API
                    </p>
                    <p className="mt-1 text-sm font-black">
                      {courierProviderStatus?.configured ? (
                        <span className="text-emerald-400">
                          CONNECTED ({courierProviderStatus.authMethod})
                        </span>
                      ) : (
                        <span className="text-rose-400">
                          CREDENTIALS REQUIRED
                        </span>
                      )}
                    </p>
                    <p className="sf-muted mt-1 text-[11px]">
                      Checkout policy: Shiprocket Live API ONLY (no rate-table fallback, no automatic free shipping).
                    </p>
                  </div>
                </div>

                {courierTestResult && (
                  <p className="mt-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-semibold">
                    {courierTestResult}
                  </p>
                )}
              </section>

              <div className="grid gap-6 xl:grid-cols-12">
              {/* LEFT: GLOBAL SETTINGS + LIVE SIMULATOR */}
              <div className="space-y-6 xl:col-span-5">
                <form
                  onSubmit={handleSaveSettings}
                  className="sf-panel rounded-2xl border p-6"
                >
                  <div className="mb-5 flex items-center justify-between gap-3">
                    <h2 className="flex items-center gap-2 text-lg font-black">
                      <Package className="h-5 w-5 text-emerald-400" />
                      Global Shipping Settings
                    </h2>
                    <span className="sf-count-pill rounded-full px-3 py-1 text-[10px] font-bold uppercase">
                      {configSource === "database"
                        ? "Database Active"
                        : "Defaults"}
                    </span>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Pickup PIN Code *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={6}
                        value={settings.pickup_pincode}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            pickup_pincode: normalizePincode(e.target.value),
                          })
                        }
                        className="sf-input w-full rounded-xl border px-3.5 py-2.5 font-mono text-sm font-bold outline-none"
                      />
                    </div>

                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Free Shipping Policy (Locked OFF)
                      </label>
                      <input
                        type="text"
                        disabled
                        value="Disabled — Live Shiprocket rates always apply"
                        className="sf-input w-full rounded-xl border px-3.5 py-2.5 text-xs font-semibold outline-none opacity-65"
                      />
                    </div>

                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Standard Packaging Weight (g)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        required
                        value={settings.packaging_weight_grams}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            packaging_weight_grams: Number(e.target.value),
                          })
                        }
                        className="sf-input w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                      />
                    </div>

                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Gift Box Extra Weight (g)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        required
                        value={settings.gift_packaging_extra_grams}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            gift_packaging_extra_grams: Number(e.target.value),
                          })
                        }
                        className="sf-input w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                      />
                    </div>

                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Gift Packaging Fee (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        step="1"
                        required
                        value={settings.gift_packaging_charge}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            gift_packaging_charge: Number(e.target.value),
                          })
                        }
                        className="sf-input w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                      />
                    </div>

                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Additional Packaging Weight (g)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        required
                        value={settings.additional_packaging_weight_grams ?? 0}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            additional_packaging_weight_grams: Number(
                              e.target.value
                            ),
                          })
                        }
                        className="sf-input w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                      />
                    </div>

                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Fallback Product Weight (g)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50000}
                        required
                        value={settings.default_product_weight_grams}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            default_product_weight_grams: Number(
                              e.target.value
                            ),
                          })
                        }
                        className="sf-input w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                      />
                    </div>

                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        COD Extra Charge (₹, if COD enabled)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        step="1"
                        value={settings.cod_charge ?? 0}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            cod_charge: Number(e.target.value),
                          })
                        }
                        className="sf-input w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                      />
                    </div>
                  </div>

                  {/* PARCEL DIMENSIONS & VOLUMETRIC WEIGHT */}
                  <div className="mt-4 rounded-xl border border-white/10 p-3.5">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
                      Default Parcel Dimensions (Volumetric Weight)
                    </p>
                    <p className="sf-muted mb-3 text-[11px]">
                      Sent to Shiprocket when per-product dimensions are not set.
                      Volumetric weight = (L × B × H) ÷ Volumetric Divisor (5000).
                    </p>
                    <div className="grid gap-3 sm:grid-cols-4">
                      <div>
                        <label className="sf-label mb-1 block text-[11px] font-bold">
                          Length (cm)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={300}
                          step="0.5"
                          placeholder="e.g. 22"
                          value={settings.default_package_length_cm ?? ""}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              default_package_length_cm:
                                e.target.value === ""
                                  ? null
                                  : Number(e.target.value),
                            })
                          }
                          className="sf-input w-full rounded-xl border px-3 py-2 text-xs outline-none"
                        />
                      </div>
                      <div>
                        <label className="sf-label mb-1 block text-[11px] font-bold">
                          Breadth (cm)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={300}
                          step="0.5"
                          placeholder="e.g. 16"
                          value={settings.default_package_breadth_cm ?? ""}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              default_package_breadth_cm:
                                e.target.value === ""
                                  ? null
                                  : Number(e.target.value),
                            })
                          }
                          className="sf-input w-full rounded-xl border px-3 py-2 text-xs outline-none"
                        />
                      </div>
                      <div>
                        <label className="sf-label mb-1 block text-[11px] font-bold">
                          Height (cm)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={300}
                          step="0.5"
                          placeholder="e.g. 12"
                          value={settings.default_package_height_cm ?? ""}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              default_package_height_cm:
                                e.target.value === ""
                                  ? null
                                  : Number(e.target.value),
                            })
                          }
                          className="sf-input w-full rounded-xl border px-3 py-2 text-xs outline-none"
                        />
                      </div>
                      <div>
                        <label className="sf-label mb-1 block text-[11px] font-bold">
                          Divisor
                        </label>
                        <input
                          type="number"
                          min={1000}
                          max={10000}
                          step="100"
                          value={settings.volumetric_divisor ?? 5000}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              volumetric_divisor: Number(e.target.value),
                            })
                          }
                          className="sf-input w-full rounded-xl border px-3 py-2 text-xs outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="mt-4">
                    <label className="sf-label mb-1.5 block text-xs font-bold">
                      Serviceability Rule Mode
                    </label>
                    <select
                      value={settings.serviceability_mode}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          serviceability_mode: e.target
                            .value as ServiceabilityMode,
                        })
                      }
                      className="sf-input w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                    >
                      <option value="all_indian_pincodes">
                        All Valid Indian PINs (Except Blocked List / Paused Zones)
                      </option>
                      <option value="zone_whitelist">
                        Restricted to Explicitly Matched Zones (No Catch-all)
                      </option>
                      <option value="whitelist_only">
                        Whitelist Only (Allowed PINs + Exact Zone PINs)
                      </option>
                      <option value="blacklist_excluded">
                        All Valid Indian PINs Excluding Blocked PINs
                      </option>
                    </select>
                  </div>

                  <div className="mt-4 grid gap-4">
                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Allowed Whitelist PIN Codes (comma-separated, used in
                        Whitelist mode)
                      </label>
                      <textarea
                        rows={2}
                        value={serviceablePinsText}
                        onChange={(e) => setServiceablePinsText(e.target.value)}
                        placeholder="e.g. 531027, 530001, 500001"
                        className="sf-input w-full rounded-xl border px-3.5 py-2 font-mono text-xs outline-none"
                      />
                    </div>

                    <div>
                      <label className="sf-label mb-1.5 block text-xs font-bold">
                        Blocked / Unserviceable PIN Codes (comma-separated)
                      </label>
                      <textarea
                        rows={2}
                        value={blockedPinsText}
                        onChange={(e) => setBlockedPinsText(e.target.value)}
                        placeholder="e.g. 744101, 795001"
                        className="sf-input w-full rounded-xl border px-3.5 py-2 font-mono text-xs outline-none"
                      />
                    </div>
                  </div>

                  <div className="mt-4 space-y-3 rounded-xl border border-white/10 p-3.5">
                    <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2.5 text-xs">
                      <p className="font-bold text-emerald-300">
                        Production Shipping Policy: Shiprocket LIVE API ONLY
                      </p>
                      <p className="sf-muted mt-1 font-normal">
                        {verifiedCourierConfigured
                          ? "Shiprocket credentials are configured. Checkout exclusively uses verified live Shiprocket rates billed on chargeable weight (max of actual packed weight and volumetric weight). Admin rate-table fallback and automatic free shipping are permanently disabled."
                          : "Shiprocket server credentials are missing. Checkout is safely blocked until Shiprocket API credentials are configured in the server environment. Admin rate-table fallback and automatic free shipping are disabled."}
                      </p>
                    </div>

                    <label className="flex cursor-pointer items-start gap-2.5 text-xs font-semibold">
                      <input
                        type="checkbox"
                        checked={settings.require_dimensions_for_checkout === true}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            require_dimensions_for_checkout: e.target.checked,
                          })
                        }
                        className="mt-0.5 h-4 w-4 accent-emerald-500"
                      />
                      <span>
                        Require Valid Parcel Dimensions Before Checkout
                        <span className="sf-muted block font-normal">
                          When checked, checkout blocks payment if neither
                          product dimensions nor default parcel L×B×H are
                          configured.
                        </span>
                      </span>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 text-xs font-semibold">
                      <input
                        type="checkbox"
                        checked={settings.cod_enabled === true}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            cod_enabled: e.target.checked,
                          })
                        }
                        className="mt-0.5 h-4 w-4 accent-emerald-500"
                      />
                      <span>
                        Enable COD Quote Policy
                        <span className="sf-muted block font-normal">
                          Allows customers and admins to check COD courier
                          serviceability and COD handling fees. Online checkout
                          still processes prepaid Razorpay payments.
                        </span>
                      </span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="sf-primary-btn mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-black disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    {savingSettings ? "Saving Settings..." : "Save Global Settings"}
                  </button>
                </form>

                {/* LIVE SHIPPING RATE SIMULATOR */}
                <section className="sf-panel rounded-2xl border p-6">
                  <h2 className="mb-1 flex items-center gap-2 text-lg font-black">
                    <Calculator className="h-5 w-5 text-amber-400" />
                    Shipping Rate Simulator
                  </h2>
                  <p className="sf-muted mb-4 text-xs">
                    Test any destination PIN code, weight, order subtotal, and
                    packaging against your current rules.
                  </p>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="sf-label mb-1 block text-[11px] font-bold">
                        Destination PIN
                      </label>
                      <input
                        type="text"
                        maxLength={6}
                        value={simPin}
                        onChange={(e) =>
                          setSimPin(normalizePincode(e.target.value))
                        }
                        className="sf-input w-full rounded-xl border px-3 py-2 font-mono text-sm font-bold outline-none"
                      />
                    </div>
                    <div>
                      <label className="sf-label mb-1 block text-[11px] font-bold">
                        Product Weight (g)
                      </label>
                      <select
                        value={simWeight}
                        onChange={(e) => setSimWeight(e.target.value)}
                        className="sf-input w-full rounded-xl border px-3 py-2 text-sm outline-none"
                      >
                        <option value="250">250 g</option>
                        <option value="500">500 g</option>
                        <option value="750">750 g</option>
                        <option value="1000">1 kg (1,000 g)</option>
                        <option value="1500">1.5 kg (1,500 g)</option>
                        <option value="2500">2.5 kg (2,500 g)</option>
                        <option value="5500">5.5 kg (5,500 g)</option>
                      </select>
                    </div>
                    <div>
                      <label className="sf-label mb-1 block text-[11px] font-bold">
                        Subtotal (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={simSubtotal}
                        onChange={(e) => setSimSubtotal(e.target.value)}
                        className="sf-input w-full rounded-xl border px-3 py-2 text-sm outline-none"
                      />
                    </div>
                    <div>
                      <label className="sf-label mb-1 block text-[11px] font-bold">
                        Packaging Type
                      </label>
                      <select
                        value={simPackaging}
                        onChange={(e) =>
                          setSimPackaging(
                            e.target.value === "gift" ? "gift" : "standard"
                          )
                        }
                        className="sf-input w-full rounded-xl border px-3 py-2 text-sm outline-none"
                      >
                        <option value="standard">Standard Packaging</option>
                        <option value="gift">Gift Box Packaging</option>
                      </select>
                    </div>
                    <div>
                      <label className="sf-label mb-1 block text-[11px] font-bold">
                        Coupon Discount (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={simDiscount}
                        onChange={(e) => setSimDiscount(e.target.value)}
                        className="sf-input w-full rounded-xl border px-3 py-2 text-sm outline-none"
                      />
                    </div>
                    <div>
                      <label className="sf-label mb-1 block text-[11px] font-bold">
                        Payment Type
                      </label>
                      <select
                        value={simPaymentType}
                        onChange={(e) =>
                          setSimPaymentType(
                            e.target.value === "cod" ? "cod" : "prepaid"
                          )
                        }
                        className="sf-input w-full rounded-xl border px-3 py-2 text-sm outline-none"
                      >
                        <option value="prepaid">Prepaid</option>
                        <option value="cod">Cash on Delivery (COD)</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2 grid grid-cols-3 gap-2">
                      <div>
                        <label className="sf-label mb-1 block text-[11px] font-bold">
                          Sim L (cm)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.5"
                          placeholder={String(
                            settings.default_package_length_cm ?? "Default"
                          )}
                          value={simLengthCm}
                          onChange={(e) => setSimLengthCm(e.target.value)}
                          className="sf-input w-full rounded-xl border px-3 py-2 text-xs outline-none"
                        />
                      </div>
                      <div>
                        <label className="sf-label mb-1 block text-[11px] font-bold">
                          Sim B (cm)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.5"
                          placeholder={String(
                            settings.default_package_breadth_cm ?? "Default"
                          )}
                          value={simBreadthCm}
                          onChange={(e) => setSimBreadthCm(e.target.value)}
                          className="sf-input w-full rounded-xl border px-3 py-2 text-xs outline-none"
                        />
                      </div>
                      <div>
                        <label className="sf-label mb-1 block text-[11px] font-bold">
                          Sim H (cm)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.5"
                          placeholder={String(
                            settings.default_package_height_cm ?? "Default"
                          )}
                          value={simHeightCm}
                          onChange={(e) => setSimHeightCm(e.target.value)}
                          className="sf-input w-full rounded-xl border px-3 py-2 text-xs outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {simulationQuote && (
                    <div className="sf-sim-box mt-4 rounded-xl border p-4 text-xs">
                      {simulationQuote.serviceable ? (
                        <div className="space-y-2">
                          <div className="flex justify-between font-bold">
                            <span>Matched Zone:</span>
                            <span className="text-emerald-400">
                              {simulationQuote.zone?.name}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Matched Weight Slab:</span>
                            <span className="font-semibold">
                              {simulationQuote.slab?.label}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Product Net Weight:</span>
                            <span className="font-semibold">
                              {formatWeightGrams(
                                simulationQuote.productWeightGrams
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Total Packaging Weight:</span>
                            <span className="font-semibold">
                              {formatWeightGrams(
                                simulationQuote.packagingWeightGrams
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Total Actual Weight:</span>
                            <span className="font-semibold">
                              {formatWeightGrams(
                                simulationQuote.totalWeightGrams
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Volumetric Weight:</span>
                            <span className="font-semibold">
                              {simulationQuote.volumetricWeightGrams != null
                                ? formatWeightGrams(
                                    simulationQuote.volumetricWeightGrams
                                  )
                                : "Not configured"}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Chargeable Weight:</span>
                            <span className="font-semibold">
                              {formatWeightGrams(
                                simulationQuote.chargeableWeightGrams
                              )}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Rate Source (Simulator):</span>
                            <span className="font-semibold text-amber-400">
                              {simulationQuote.rateSourceLabel}
                            </span>
                          </div>
                          {simulationQuote.estimatedDays && (
                            <div className="flex justify-between">
                              <span>Estimated Delivery:</span>
                              <span className="font-semibold">
                                {simulationQuote.estimatedDays}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span>Base Slab Shipping:</span>
                            <span>₹{simulationQuote.baseShippingCharge}</span>
                          </div>
                          {simulationQuote.codCharge > 0 && (
                            <div className="flex justify-between">
                              <span>COD Charge:</span>
                              <span>₹{simulationQuote.codCharge}</span>
                            </div>
                          )}
                          <div className="flex justify-between border-t border-white/10 pt-2 text-sm font-black">
                            <span>Charged Delivery Fee:</span>
                            <span className="text-emerald-400">
                              {simulationQuote.freeShippingApplied
                                ? "FREE (Admin-Funded)"
                                : `₹${simulationQuote.shippingCharge}`}
                            </span>
                          </div>
                          {simulationQuote.merchantShippingSubsidy > 0 && (
                            <div className="flex justify-between font-bold text-amber-400">
                              <span>Business Shipping Cost Impact (Subsidy):</span>
                              <span>
                                −₹{simulationQuote.merchantShippingSubsidy}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between font-bold">
                            <span>Payable Total:</span>
                            <span>₹{simulationQuote.payableTotal}</span>
                          </div>
                          {simulationQuote.dimensionsWarning && (
                            <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-500/10 p-2 text-[11px] text-amber-300">
                              {simulationQuote.dimensionsWarning}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="font-semibold text-rose-400">
                          Not Serviceable: {simulationQuote.error}
                        </p>
                      )}
                    </div>
                  )}
                </section>
              </div>

              {/* RIGHT: DELIVERY ZONES & WEIGHT RATE SLABS */}
              <div className="space-y-6 xl:col-span-7">
                <section className="sf-panel rounded-2xl border p-6">
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="flex items-center gap-2 text-lg font-black">
                        <MapPin className="h-5 w-5 text-emerald-400" />
                        Delivery Zones &amp; Weight Rate Slabs
                      </h2>
                      <p className="sf-muted mt-1 text-xs">
                        Lower priority numbers match first. Exact PINs match
                        before PIN prefixes, followed by the Default fallback
                        zone.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowNewZoneForm((v) => !v)}
                      className="sf-primary-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-black"
                    >
                      <Plus className="h-4 w-4" />
                      {showNewZoneForm ? "Cancel" : "Add Delivery Zone"}
                    </button>
                  </div>

                  {/* CREATE NEW ZONE FORM */}
                  {showNewZoneForm && (
                    <form
                      onSubmit={handleCreateZone}
                      className="sf-subpanel mb-6 rounded-2xl border p-5"
                    >
                      <h3 className="mb-4 text-sm font-black">
                        Create New Delivery Zone
                      </h3>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <input
                          required
                          placeholder="Zone Name (e.g. Coastal Andhra)"
                          value={newZone.name}
                          onChange={(e) =>
                            setNewZone({ ...newZone, name: e.target.value })
                          }
                          className="sf-input rounded-xl border px-3 py-2 text-sm outline-none"
                        />
                        <input
                          placeholder="Zone Code (e.g. coastal_ap)"
                          value={newZone.code}
                          onChange={(e) =>
                            setNewZone({ ...newZone, code: e.target.value })
                          }
                          className="sf-input rounded-xl border px-3 py-2 font-mono text-sm outline-none"
                        />
                        <input
                          placeholder="PIN Prefixes (e.g. 531, 532, 533)"
                          value={newZone.prefixesText}
                          onChange={(e) =>
                            setNewZone({
                              ...newZone,
                              prefixesText: e.target.value,
                            })
                          }
                          className="sf-input rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                        />
                        <input
                          placeholder="Exact PINs (e.g. 531027, 530001)"
                          value={newZone.exactPinsText}
                          onChange={(e) =>
                            setNewZone({
                              ...newZone,
                              exactPinsText: e.target.value,
                            })
                          }
                          className="sf-input rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                        />
                        <input
                          placeholder="Estimated Days (e.g. 2-4 business days)"
                          value={newZone.estimated_days}
                          onChange={(e) =>
                            setNewZone({
                              ...newZone,
                              estimated_days: e.target.value,
                            })
                          }
                          className="sf-input rounded-xl border px-3 py-2 text-sm outline-none"
                        />
                        <input
                          type="number"
                          min={1}
                          placeholder="Priority (10 = high)"
                          value={newZone.priority}
                          onChange={(e) =>
                            setNewZone({
                              ...newZone,
                              priority: Number(e.target.value),
                            })
                          }
                          className="sf-input rounded-xl border px-3 py-2 text-sm outline-none"
                        />
                      </div>
                      <div className="mt-3 flex flex-wrap gap-4 text-xs">
                        <label className="flex items-center gap-2 font-semibold">
                          <input
                            type="checkbox"
                            checked={newZone.is_serviceable}
                            onChange={(e) =>
                              setNewZone({
                                ...newZone,
                                is_serviceable: e.target.checked,
                              })
                            }
                          />
                          Serviceable
                        </label>
                        <label className="flex items-center gap-2 font-semibold">
                          <input
                            type="checkbox"
                            checked={newZone.is_default}
                            onChange={(e) =>
                              setNewZone({
                                ...newZone,
                                is_default: e.target.checked,
                              })
                            }
                          />
                          Default Fallback Zone
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={busyId === "create-zone"}
                        className="sf-primary-btn mt-4 rounded-xl px-5 py-2.5 text-xs font-black"
                      >
                        {busyId === "create-zone"
                          ? "Creating..."
                          : "Save New Zone"}
                      </button>
                    </form>
                  )}

                  {/* ZONE LIST WITH NESTED SLABS */}
                  <div className="space-y-5">
                    {zones.map((zone) => {
                      const zoneSlabs = slabs
                        .filter((s) => s.zone_id === zone.id)
                        .sort(
                          (a, b) =>
                            Number(a.min_weight_grams) -
                            Number(b.min_weight_grams)
                        );
                      const isEditingThis = editingZone?.id === zone.id;

                      return (
                        <article
                          key={zone.id}
                          className="sf-subpanel rounded-2xl border p-5"
                        >
                          {isEditingThis && editingZone ? (
                            <form
                              onSubmit={handleUpdateZone}
                              className="space-y-3"
                            >
                              <div className="grid gap-3 sm:grid-cols-2">
                                <input
                                  required
                                  value={editingZone.name}
                                  onChange={(e) =>
                                    setEditingZone({
                                      ...editingZone,
                                      name: e.target.value,
                                    })
                                  }
                                  className="sf-input rounded-xl border px-3 py-2 text-sm font-bold outline-none"
                                />
                                <input
                                  value={editingZone.estimated_days}
                                  onChange={(e) =>
                                    setEditingZone({
                                      ...editingZone,
                                      estimated_days: e.target.value,
                                    })
                                  }
                                  placeholder="Estimated days"
                                  className="sf-input rounded-xl border px-3 py-2 text-sm outline-none"
                                />
                                <input
                                  value={editingZone.prefixesText}
                                  onChange={(e) =>
                                    setEditingZone({
                                      ...editingZone,
                                      prefixesText: e.target.value,
                                    })
                                  }
                                  placeholder="Prefixes e.g. 50, 51, 52, 53"
                                  className="sf-input rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                                />
                                <input
                                  value={editingZone.exactPinsText}
                                  onChange={(e) =>
                                    setEditingZone({
                                      ...editingZone,
                                      exactPinsText: e.target.value,
                                    })
                                  }
                                  placeholder="Exact PINs"
                                  className="sf-input rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  value={editingZone.priority}
                                  onChange={(e) =>
                                    setEditingZone({
                                      ...editingZone,
                                      priority: Number(e.target.value),
                                    })
                                  }
                                  className="sf-input rounded-xl border px-3 py-2 text-sm outline-none"
                                />
                                <div className="flex flex-wrap items-center gap-4 text-xs">
                                  <label className="flex items-center gap-1.5 font-semibold">
                                    <input
                                      type="checkbox"
                                      checked={editingZone.is_serviceable}
                                      onChange={(e) =>
                                        setEditingZone({
                                          ...editingZone,
                                          is_serviceable: e.target.checked,
                                        })
                                      }
                                    />
                                    Serviceable
                                  </label>
                                  <label className="flex items-center gap-1.5 font-semibold">
                                    <input
                                      type="checkbox"
                                      checked={editingZone.is_active}
                                      onChange={(e) =>
                                        setEditingZone({
                                          ...editingZone,
                                          is_active: e.target.checked,
                                        })
                                      }
                                    />
                                    Active
                                  </label>
                                  <label className="flex items-center gap-1.5 font-semibold">
                                    <input
                                      type="checkbox"
                                      checked={editingZone.is_default}
                                      onChange={(e) =>
                                        setEditingZone({
                                          ...editingZone,
                                          is_default: e.target.checked,
                                        })
                                      }
                                    />
                                    Default
                                  </label>
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <button
                                  type="submit"
                                  disabled={busyId === `zone-${zone.id}`}
                                  className="sf-primary-btn rounded-xl px-4 py-2 text-xs font-black"
                                >
                                  Save Zone
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingZone(null)}
                                  className="sf-secondary-btn rounded-xl px-4 py-2 text-xs font-bold"
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-base font-black">
                                    {zone.name}
                                  </h3>
                                  <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10px] font-bold">
                                    {zone.code}
                                  </span>
                                  <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-bold">
                                    Priority #{zone.priority}
                                  </span>
                                  {zone.is_default && (
                                    <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                                      Default Catch-all
                                    </span>
                                  )}
                                  {!zone.is_serviceable && (
                                    <span className="rounded-md bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                                      Paused
                                    </span>
                                  )}
                                </div>
                                <p className="sf-muted mt-1 text-xs">
                                  Prefixes:{" "}
                                  <span className="font-mono">
                                    {zone.pincode_prefixes?.length
                                      ? zone.pincode_prefixes.join(", ")
                                      : "None (Catch-all)"}
                                  </span>
                                  {zone.exact_pincodes?.length ? (
                                    <>
                                      {" "}
                                      · Exact PINs:{" "}
                                      <span className="font-mono">
                                        {zone.exact_pincodes.join(", ")}
                                      </span>
                                    </>
                                  ) : null}
                                  {zone.estimated_days
                                    ? ` · ETA: ${zone.estimated_days}`
                                    : ""}
                                </p>
                              </div>

                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingZone({
                                      id: zone.id,
                                      code: zone.code,
                                      name: zone.name,
                                      description: zone.description || "",
                                      prefixesText: (
                                        zone.pincode_prefixes || []
                                      ).join(", "),
                                      exactPinsText: (
                                        zone.exact_pincodes || []
                                      ).join(", "),
                                      estimated_days: zone.estimated_days || "",
                                      priority: zone.priority,
                                      is_serviceable: zone.is_serviceable,
                                      is_default: zone.is_default,
                                      is_active: zone.is_active,
                                    })
                                  }
                                  className="sf-secondary-btn rounded-xl px-3 py-1.5 text-xs font-bold"
                                >
                                  Edit Zone
                                </button>
                                {!zone.is_default && (
                                  <button
                                    type="button"
                                    disabled={busyId === `del-zone-${zone.id}`}
                                    onClick={() =>
                                      void handleDeleteZone(zone.id)
                                    }
                                    className="rounded-xl border border-rose-400/30 px-2.5 py-1.5 text-xs font-bold text-rose-400 hover:bg-rose-500/10"
                                    title="Delete Zone"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {/* WEIGHT SLABS TABLE */}
                          <div className="mt-4 overflow-x-auto">
                            <table className="w-full min-w-[540px] text-left text-xs">
                              <thead>
                                <tr className="sf-muted border-b border-white/10 text-[10px] uppercase">
                                  <th className="py-2 pr-2">Slab Label</th>
                                  <th className="px-2 py-2">Min (g)</th>
                                  <th className="px-2 py-2">Max (g)</th>
                                  <th className="px-2 py-2">Base Rate (₹)</th>
                                  <th className="px-2 py-2">+₹ / Extra kg</th>
                                  <th className="py-2 pl-2 text-right">
                                    Actions
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {zoneSlabs.map((slab) => (
                                  <tr
                                    key={slab.id}
                                    className="border-b border-white/5"
                                  >
                                    <td className="py-2 pr-2">
                                      <input
                                        type="text"
                                        value={slab.label}
                                        onChange={(e) =>
                                          setSlabs((curr) =>
                                            curr.map((s) =>
                                              s.id === slab.id
                                                ? { ...s, label: e.target.value }
                                                : s
                                            )
                                          )
                                        }
                                        className="sf-input w-full rounded-lg border px-2 py-1 text-xs outline-none"
                                      />
                                    </td>
                                    <td className="px-2 py-2">
                                      <input
                                        type="number"
                                        min={0}
                                        value={slab.min_weight_grams}
                                        onChange={(e) =>
                                          setSlabs((curr) =>
                                            curr.map((s) =>
                                              s.id === slab.id
                                                ? {
                                                    ...s,
                                                    min_weight_grams: Number(
                                                      e.target.value
                                                    ),
                                                  }
                                                : s
                                            )
                                          )
                                        }
                                        className="sf-input w-20 rounded-lg border px-2 py-1 text-xs outline-none"
                                      />
                                    </td>
                                    <td className="px-2 py-2">
                                      <input
                                        type="number"
                                        min={0}
                                        placeholder="∞"
                                        value={slab.max_weight_grams ?? ""}
                                        onChange={(e) =>
                                          setSlabs((curr) =>
                                            curr.map((s) =>
                                              s.id === slab.id
                                                ? {
                                                    ...s,
                                                    max_weight_grams:
                                                      e.target.value === ""
                                                        ? null
                                                        : Number(
                                                            e.target.value
                                                          ),
                                                  }
                                                : s
                                            )
                                          )
                                        }
                                        className="sf-input w-20 rounded-lg border px-2 py-1 text-xs outline-none"
                                      />
                                    </td>
                                    <td className="px-2 py-2">
                                      <input
                                        type="number"
                                        min={0}
                                        value={slab.rate}
                                        onChange={(e) =>
                                          setSlabs((curr) =>
                                            curr.map((s) =>
                                              s.id === slab.id
                                                ? {
                                                    ...s,
                                                    rate: Number(
                                                      e.target.value
                                                    ),
                                                  }
                                                : s
                                            )
                                          )
                                        }
                                        className="sf-input w-20 rounded-lg border px-2 py-1 text-xs font-bold outline-none"
                                      />
                                    </td>
                                    <td className="px-2 py-2">
                                      <input
                                        type="number"
                                        min={0}
                                        value={slab.additional_per_kg_rate}
                                        onChange={(e) =>
                                          setSlabs((curr) =>
                                            curr.map((s) =>
                                              s.id === slab.id
                                                ? {
                                                    ...s,
                                                    additional_per_kg_rate:
                                                      Number(e.target.value),
                                                  }
                                                : s
                                            )
                                          )
                                        }
                                        className="sf-input w-20 rounded-lg border px-2 py-1 text-xs outline-none"
                                      />
                                    </td>
                                    <td className="py-2 pl-2 text-right">
                                      <div className="inline-flex gap-1.5">
                                        <button
                                          type="button"
                                          disabled={busyId === `slab-${slab.id}`}
                                          onClick={() =>
                                            void handleQuickSaveSlab(slab)
                                          }
                                          className="rounded-lg bg-emerald-500/20 px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/30"
                                        >
                                          Save
                                        </button>
                                        <button
                                          type="button"
                                          disabled={
                                            busyId === `del-slab-${slab.id}`
                                          }
                                          onClick={() =>
                                            void handleDeleteSlab(slab.id)
                                          }
                                          className="rounded-lg bg-rose-500/15 px-2 py-1 text-[11px] font-bold text-rose-400 hover:bg-rose-500/25"
                                          title="Delete Slab"
                                        >
                                          ×
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          {/* ADD SLAB TO THIS ZONE */}
                          {newSlabForZone === zone.id ? (
                            <form
                              onSubmit={handleCreateSlab}
                              className="mt-3 grid gap-2 rounded-xl border border-white/10 p-3 sm:grid-cols-6"
                            >
                              <input
                                required
                                placeholder="Label"
                                value={newSlabDraft.label}
                                onChange={(e) =>
                                  setNewSlabDraft({
                                    ...newSlabDraft,
                                    label: e.target.value,
                                  })
                                }
                                className="sf-input rounded-lg border px-2.5 py-1.5 text-xs sm:col-span-2"
                              />
                              <input
                                type="number"
                                required
                                min={0}
                                placeholder="Min g"
                                value={newSlabDraft.min_weight_grams}
                                onChange={(e) =>
                                  setNewSlabDraft({
                                    ...newSlabDraft,
                                    min_weight_grams: e.target.value,
                                  })
                                }
                                className="sf-input rounded-lg border px-2.5 py-1.5 text-xs"
                              />
                              <input
                                type="number"
                                min={0}
                                placeholder="Max g"
                                value={newSlabDraft.max_weight_grams}
                                onChange={(e) =>
                                  setNewSlabDraft({
                                    ...newSlabDraft,
                                    max_weight_grams: e.target.value,
                                  })
                                }
                                className="sf-input rounded-lg border px-2.5 py-1.5 text-xs"
                              />
                              <input
                                type="number"
                                required
                                min={0}
                                placeholder="Rate ₹"
                                value={newSlabDraft.rate}
                                onChange={(e) =>
                                  setNewSlabDraft({
                                    ...newSlabDraft,
                                    rate: e.target.value,
                                  })
                                }
                                className="sf-input rounded-lg border px-2.5 py-1.5 text-xs"
                              />
                              <div className="flex gap-1.5">
                                <button
                                  type="submit"
                                  className="sf-primary-btn flex-1 rounded-lg px-3 py-1.5 text-xs font-black"
                                >
                                  Add
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setNewSlabForZone("")}
                                  className="sf-secondary-btn rounded-lg px-2.5 py-1.5 text-xs"
                                >
                                  ✕
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setNewSlabForZone(zone.id);
                                setNewSlabDraft({
                                  zone_id: zone.id,
                                  label: "Custom slab",
                                  min_weight_grams: "5001",
                                  max_weight_grams: "",
                                  rate: "300",
                                  additional_per_kg_rate: "50",
                                  is_active: true,
                                });
                              }}
                              className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-emerald-400 hover:underline"
                            >
                              <Plus className="h-3.5 w-3.5" /> Add Weight Slab
                            </button>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>

                <div className="sf-panel flex items-center gap-3 rounded-2xl border p-4 text-xs">
                  <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-400" />
                  <p className="sf-muted">
                    Every Razorpay order and saved Supabase order revalidates
                    product weights from <code className="font-mono">products.sf_weight_grams</code>,
                    destination PIN zone, weight slab, and free-shipping
                    threshold on the server.
                  </p>
                </div>
              </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <style jsx global>{`
        .sf-shipping {
          --page: #07100f;
          --surface: #101b19;
          --surface-2: #142320;
          --text: #edf8f3;
          --muted: #9ab0a7;
          --border: #2b4039;
          --input: #0b1513;
          background: var(--page);
          color: var(--text);
        }
        .sf-shipping[data-theme="light"] {
          --page: #f3f7f5;
          --surface: #ffffff;
          --surface-2: #f0f7f3;
          --text: #17352b;
          --muted: #526b60;
          --border: #d6e4dc;
          --input: #ffffff;
        }
        .sf-shell {
          background: var(--page);
          color: var(--text);
        }
        .sf-header {
          background: color-mix(in srgb, var(--page) 92%, transparent);
          border-color: var(--border);
        }
        .sf-hero {
          background: linear-gradient(135deg, #10352c, #0d211f 58%, #17251f);
          border-color: #245344;
        }
        .sf-shipping[data-theme="light"] .sf-hero {
          background: linear-gradient(135deg, #e2f7eb, #f5fcf7 58%, #fff8e5);
          border-color: #c7e4d3;
        }
        .sf-eyebrow {
          color: #fbbf24;
          border-color: #b8872d66;
          background: #fbbf2412;
        }
        .sf-shipping[data-theme="light"] .sf-eyebrow {
          color: #92500b;
          background: #fff0c2;
          border-color: #f2d27b;
        }
        .sf-panel {
          background: var(--surface);
          border-color: var(--border);
        }
        .sf-subpanel,
        .sf-sim-box {
          background: var(--surface-2);
          border-color: var(--border);
        }
        .sf-muted {
          color: var(--muted);
        }
        .sf-label {
          color: var(--text);
        }
        .sf-input {
          color: var(--text);
          background: var(--input);
          border-color: var(--border);
        }
        .sf-input option {
          background: var(--surface);
          color: var(--text);
        }
        .sf-secondary-btn {
          color: var(--text);
          border: 1px solid var(--border);
          background: var(--surface-2);
        }
        .sf-theme-btn {
          color: #a16207;
          background: #fffbeb;
          border: 1px solid #fde68a;
        }
        .sf-shipping[data-theme="dark"] .sf-theme-btn {
          color: #fcd34d;
          background: #fbbf2414;
          border-color: #fbbf2438;
        }
        .sf-primary-btn {
          color: #052e22;
          background: #34d399;
        }
        .sf-primary-btn:hover {
          background: #6ee7b7;
        }
        .sf-count-pill {
          color: #047857;
          background: #d1fae5;
        }
        .sf-shipping[data-theme="dark"] .sf-count-pill {
          color: #6ee7b7;
          background: #064e3b80;
        }
      `}</style>
    </main>
  );
}
