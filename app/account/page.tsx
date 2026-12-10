"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useTheme } from "@/components/theme/ThemeProvider";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import SiteFooter from "@/components/layout/SiteFooter";
import ReferralRewardsPanel from "@/components/referrals/ReferralRewardsPanel";
import type { SavedAddress } from "@/app/api/addresses/route";
import {
  INDIAN_STATES_AND_UTS,
  composeCityWithDistrict,
  getDistrictsForIndianState,
  normalizeIndianStateName,
  splitCityAndDistrict,
} from "@/lib/indian-states";

type SupportTicketItem = {
  id: string;
  ticket_number: string;
  category: string;
  subject: string;
  description: string;
  order_id: string | null;
  status: string;
  priority: string;
  created_at: string;
  updated_at: string;
};

export default function AccountPage() {
  const router = useRouter();
  const { dict, formatDate } = useLanguage();
  const {
    initialized,
    isAuthenticated,
    role,
    user,
    displayName,
    getValidAccessToken,
    logout: authLogout,
  } = useAuth();

  const { theme, toggleTheme } = useTheme();
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");

  // Profile Edit State (wired to GET/PATCH /api/account/profile)
  const [profileFullName, setProfileFullName] = useState("");
  const [profilePhone, setProfilePhone] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileStatus, setProfileStatus] = useState("");

  // Saved Addresses State (Add / Edit / Set Default / Delete)
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(true);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addrLabel, setAddrLabel] = useState("Home");
  const [addrName, setAddrName] = useState("");
  const [addrMobile, setAddrMobile] = useState("");
  const [addrLine, setAddrLine] = useState("");
  const [addrCity, setAddrCity] = useState("");
  const [addrDistrict, setAddrDistrict] = useState("");
  const [addrState, setAddrState] = useState("");
  const [addrPin, setAddrPin] = useState("");
  const [addrDefault, setAddrDefault] = useState(false);
  const [savingAddr, setSavingAddr] = useState(false);
  const [addrStatus, setAddrStatus] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);

  // Customer Support Tickets State (wired to /api/support/tickets)
  const [tickets, setTickets] = useState<SupportTicketItem[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const [ticketsMigrationPending, setTicketsMigrationPending] = useState(false);
  const [showTicketForm, setShowTicketForm] = useState(false);
  const [ticketCategory, setTicketCategory] = useState("order_issue");
  const [ticketOrderId, setTicketOrderId] = useState("");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketDescription, setTicketDescription] = useState("");
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [ticketStatus, setTicketStatus] = useState("");
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyBusyId, setReplyBusyId] = useState<string | null>(null);

  const availableDistricts = useMemo(
    () => getDistrictsForIndianState(addrState),
    [addrState]
  );

  const loadProfile = useCallback(async () => {
    try {
      const token = await getValidAccessToken();
      if (!token) return;
      const res = await fetch("/api/account/profile", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && json.profile) {
        setProfileFullName(String(json.profile.full_name || ""));
        setProfilePhone(String(json.profile.phone || ""));
      }
    } catch {
      // Non-blocking
    }
  }, [getValidAccessToken]);

  const loadAddresses = useCallback(async () => {
    setAddressesLoading(true);
    try {
      const token = await getValidAccessToken();
      if (!token) return;

      const res = await fetch("/api/addresses", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && Array.isArray(json.addresses)) {
        setAddresses(json.addresses);
      }
    } catch {
      // Leave addresses empty without disrupting account page.
    } finally {
      setAddressesLoading(false);
    }
  }, [getValidAccessToken]);

  const loadTickets = useCallback(async () => {
    setTicketsLoading(true);
    try {
      const token = await getValidAccessToken();
      if (!token) return;

      const res = await fetch("/api/support/tickets", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setTickets(Array.isArray(json.tickets) ? json.tickets : []);
        setTicketsMigrationPending(Boolean(json.migrationPending));
      }
    } catch {
      // Non-blocking
    } finally {
      setTicketsLoading(false);
    }
  }, [getValidAccessToken]);

  useEffect(() => {
    if (!initialized) return;

    if (!isAuthenticated) {
      router.replace("/login?next=/account");
      return;
    }

    if (role === "business_partner") {
      router.replace("/partner");
      return;
    }

    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        void loadProfile();
        void loadAddresses();
        void loadTickets();
      }
    });
    return () => {
      active = false;
    };
  }, [
    initialized,
    isAuthenticated,
    role,
    router,
    loadProfile,
    loadAddresses,
    loadTickets,
  ]);

  function resetAddressForm() {
    setEditingAddressId(null);
    setAddrLabel("Home");
    setAddrName("");
    setAddrMobile("");
    setAddrLine("");
    setAddrCity("");
    setAddrDistrict("");
    setAddrState("");
    setAddrPin("");
    setAddrDefault(false);
    setShowAddForm(false);
  }

  function startEditAddress(entry: SavedAddress) {
    const normalizedState = normalizeIndianStateName(entry.state);
    const parsedLocation = splitCityAndDistrict(entry.city, normalizedState);
    setEditingAddressId(entry.id);
    setAddrLabel(entry.label || "Home");
    setAddrName(entry.customer_name || "");
    setAddrMobile(entry.customer_mobile || "");
    setAddrLine(entry.address || "");
    setAddrCity(parsedLocation.city);
    setAddrDistrict(parsedLocation.district);
    setAddrState(normalizedState);
    setAddrPin(entry.pincode || "");
    setAddrDefault(Boolean(entry.is_default));
    setShowAddForm(true);
    setAddrStatus("");
    setError("");
  }

  async function handleSaveProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingProfile) return;

    setSavingProfile(true);
    setError("");
    setProfileStatus("");

    try {
      const token = await getValidAccessToken();
      if (!token) {
        router.replace("/login?next=/account");
        return;
      }

      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          full_name: profileFullName.trim(),
          phone: profilePhone.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to update profile.");
      }

      setProfileStatus(json.message || "Profile updated successfully.");
      setEditingProfile(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dict.errors.generic);
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveAddress(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingAddr) return;

    setSavingAddr(true);
    setError("");
    setAddrStatus("");

    try {
      const token = await getValidAccessToken();
      if (!token) {
        router.replace("/login?next=/account");
        return;
      }

      const payload = {
        ...(editingAddressId ? { id: editingAddressId } : {}),
        label: addrLabel.trim() || "Home",
        customer_name: addrName.trim(),
        customer_mobile: addrMobile.trim(),
        address: addrLine.trim(),
        city: composeCityWithDistrict(addrCity, addrDistrict),
        state: normalizeIndianStateName(addrState),
        pincode: addrPin.trim(),
        is_default: addrDefault,
      };

      const res = await fetch("/api/addresses", {
        method: editingAddressId ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || dict.errors.generic);
      }

      const wasEdit = Boolean(editingAddressId);
      resetAddressForm();
      setAddrStatus(
        wasEdit
          ? "Delivery address updated."
          : dict.account.addressSavedSuccess
      );
      await loadAddresses();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dict.errors.generic);
    } finally {
      setSavingAddr(false);
    }
  }

  async function handleSetDefaultAddress(entry: SavedAddress) {
    setError("");
    setAddrStatus("");

    try {
      const token = await getValidAccessToken();
      if (!token) {
        router.replace("/login?next=/account");
        return;
      }

      const res = await fetch("/api/addresses", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: entry.id,
          is_default: true,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to set default address.");
      }

      setAddrStatus(`"${entry.label}" set as your default delivery address.`);
      await loadAddresses();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dict.errors.generic);
    }
  }

  async function handleDeleteAddress(id: string) {
    setError("");
    setAddrStatus("");

    try {
      const token = await getValidAccessToken();
      if (!token) {
        router.replace("/login?next=/account");
        return;
      }

      const res = await fetch("/api/addresses", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || dict.errors.generic);
      }

      if (editingAddressId === id) {
        resetAddressForm();
      }
      setAddrStatus(dict.account.addressDeletedSuccess);
      await loadAddresses();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dict.errors.generic);
    }
  }

  async function handleCreateTicket(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submittingTicket) return;

    setSubmittingTicket(true);
    setError("");
    setTicketStatus("");

    try {
      const token = await getValidAccessToken();
      if (!token) {
        router.replace("/login?next=/account");
        return;
      }

      const res = await fetch("/api/support/tickets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          category: ticketCategory,
          order_id: ticketOrderId.trim() || undefined,
          subject: ticketSubject.trim(),
          description: ticketDescription.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to submit support ticket.");
      }

      setTicketSubject("");
      setTicketDescription("");
      setTicketOrderId("");
      setShowTicketForm(false);
      setTicketStatus(
        json.message || "Support ticket created. Our team will respond shortly."
      );
      await loadTickets();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dict.errors.generic);
    } finally {
      setSubmittingTicket(false);
    }
  }

  async function handleTicketReply(ticketId: string) {
    const replyText = String(replyDrafts[ticketId] || "").trim();
    if (replyText.length < 2 || replyBusyId) return;

    setReplyBusyId(ticketId);
    setError("");
    setTicketStatus("");

    try {
      const token = await getValidAccessToken();
      if (!token) {
        router.replace("/login?next=/account");
        return;
      }

      const res = await fetch("/api/support/tickets", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ticket_id: ticketId,
          reply: replyText,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to send reply.");
      }

      setReplyDrafts((prev) => ({ ...prev, [ticketId]: "" }));
      setTicketStatus("Your reply has been added to the ticket.");
      await loadTickets();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : dict.errors.generic);
    } finally {
      setReplyBusyId(null);
    }
  }

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setError("");

    try {
      await authLogout();
      router.replace("/");
      router.refresh();
    } catch {
      setError("Sign out failed. Please try again.");
      setLoggingOut(false);
    }
  }

  const loading = !initialized || (isAuthenticated && role === "business_partner");

  const customer = {
    email: user?.email || "",
    name:
      profileFullName.trim() || displayName || dict.account.retailCustomerBadge,
    createdAt: user?.created_at || "",
  };

  if (loading) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f8f7f2] px-4">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-900/15 border-t-emerald-900" />
          <p className="mt-4 text-sm font-medium text-emerald-950">
            {dict.account.loadingAccount}
          </p>
        </div>
      </main>
    );
  }

  const joinedLabel = customer.createdAt
    ? formatDate(customer.createdAt)
    : dict.account.retailCustomerBadge;

  return (
    <main
      data-theme={theme}
      className="customer-account min-h-screen bg-[#f8f7f2] text-[#18372b] transition-colors duration-300"
    >
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#073d2b] text-white shadow-lg">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex min-w-0 items-center gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-amber-300/40 bg-white text-xl">
              🍯
            </div>

            <div className="min-w-0">
              <p className="truncate text-base font-black tracking-wide sm:text-lg">
                {dict.common.brandName}
              </p>
              <p className="text-[10px] font-bold tracking-[0.24em] text-amber-300 sm:text-xs">
                {dict.common.brandSubName}
              </p>
            </div>
          </Link>

          <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
            <LanguageSelector variant="compact" />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === "light" ? dict.common.darkMode : dict.common.lightMode
              }
              className="rounded-full border border-amber-300/50 bg-amber-300/10 px-3 py-2 text-xs font-bold text-amber-200 transition hover:bg-amber-300/20 sm:px-4 sm:text-sm"
            >
              {theme === "light"
                ? `🌙 ${dict.common.darkMode}`
                : `☀️ ${dict.common.lightMode}`}
            </button>
            <Link
              href="/shop"
              className="rounded-full border border-white/30 px-3 py-2 text-xs font-semibold transition hover:bg-white/10 sm:px-5 sm:text-sm"
            >
              {dict.account.exploreShop}
            </Link>

            <button
              onClick={() => void logout()}
              disabled={loggingOut}
              className="rounded-full bg-white px-3 py-2 text-xs font-bold text-emerald-950 transition hover:bg-amber-100 disabled:opacity-60 sm:px-5 sm:text-sm"
            >
              {loggingOut ? dict.account.signingOut : dict.account.signOut}
            </button>
          </div>
        </div>
      </header>

      {/* Welcome Banner */}
      <section className="relative overflow-hidden bg-gradient-to-r from-[#073d2b] via-[#0b6040] to-[#155d3c]">
        <div className="pointer-events-none absolute -right-20 -top-28 h-80 w-80 rounded-full border border-amber-300/20" />
        <div className="pointer-events-none absolute -bottom-40 right-1/4 h-80 w-80 rounded-full border border-white/10" />

        <div className="relative mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8 lg:py-16">
          <p className="text-xs font-bold uppercase tracking-[0.28em] text-amber-300">
            {dict.account.personalSpace}
          </p>

          <h1 className="mt-3 max-w-3xl text-3xl font-black leading-tight text-white sm:text-4xl lg:text-5xl">
            {dict.account.welcomeBackPrefix}{" "}
            <span className="text-amber-300">{customer.name}</span>
          </h1>

          <p className="mt-4 max-w-2xl text-sm leading-7 text-emerald-50/85 sm:text-base">
            {dict.account.bannerBody}
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/shop"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-amber-300 px-6 py-3 text-sm font-extrabold text-emerald-950 shadow-lg transition hover:-translate-y-0.5 hover:bg-amber-200"
            >
              {dict.account.exploreCollection} <span>→</span>
            </Link>

            <Link
              href="/orders"
              className="inline-flex items-center justify-center rounded-full border border-white/35 px-6 py-3 text-sm font-bold text-white transition hover:bg-white/10"
            >
              {dict.account.viewMyOrders}
            </Link>
          </div>
        </div>
      </section>

      {/* Main Dashboard */}
      <section className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        {error && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <div className="mb-7 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-700">
              {dict.account.customerDashboard}
            </p>
            <h2 className="mt-2 text-2xl font-black text-emerald-950 sm:text-3xl">
              {dict.account.yourAccount}
            </h2>
            <p className="mt-2 text-sm text-stone-600">
              {dict.account.accountIntro}
            </p>
          </div>

          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800">
            {dict.account.retailCustomerBadge}
          </span>
        </div>

        {/* Account Details + Edit Profile */}
        <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
          <section className="rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-emerald-950 text-2xl font-black text-amber-300">
                  {customer.name.charAt(0).toUpperCase()}
                </div>

                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">
                    {dict.account.myProfile}
                  </p>
                  <h3 className="mt-1 break-words text-xl font-extrabold text-emerald-950">
                    {customer.name}
                  </h3>
                  <p className="mt-1 break-all text-sm text-stone-600">
                    {customer.email}
                  </p>
                  {profilePhone && (
                    <p className="mt-0.5 text-xs font-semibold text-stone-500">
                      Mobile: {profilePhone}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setEditingProfile((open) => !open);
                  setProfileStatus("");
                }}
                className="rounded-full border border-emerald-800/30 bg-[#f8f7f2] px-4 py-2 text-xs font-bold text-emerald-900 transition hover:bg-emerald-50"
              >
                {editingProfile ? dict.common.cancel : "Edit Profile"}
              </button>
            </div>

            {profileStatus && (
              <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
                {profileStatus}
              </p>
            )}

            {editingProfile && (
              <form
                onSubmit={handleSaveProfile}
                className="mt-5 grid gap-4 rounded-2xl border border-stone-200 bg-[#f8f7f2] p-4 sm:grid-cols-2"
              >
                <div>
                  <label
                    htmlFor="account-full-name"
                    className="mb-1 block text-xs font-bold text-stone-700"
                  >
                    Full Name
                  </label>
                  <input
                    id="account-full-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={profileFullName}
                    onChange={(e) => setProfileFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="account-phone"
                    className="mb-1 block text-xs font-bold text-stone-700"
                  >
                    10-Digit Mobile Number (Optional)
                  </label>
                  <input
                    id="account-phone"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={profilePhone}
                    onChange={(e) =>
                      setProfilePhone(
                        e.target.value.replace(/\D/g, "").slice(0, 10)
                      )
                    }
                    placeholder="9876543210"
                    className="w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="rounded-full bg-emerald-900 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
                  >
                    {savingProfile ? dict.common.saving : "Save Profile"}
                  </button>
                </div>
              </form>
            )}

            <div className="mt-7 grid gap-4 border-t border-stone-100 pt-5 sm:grid-cols-3">
              <div className="rounded-2xl bg-[#f8f7f2] p-4">
                <p className="text-xs font-medium text-stone-500">
                  {dict.account.accountTypeLabel}
                </p>
                <p className="mt-2 font-bold text-emerald-950">
                  {dict.account.retailCustomerBadge}
                </p>
              </div>

              <div className="rounded-2xl bg-[#f8f7f2] p-4">
                <p className="text-xs font-medium text-stone-500">
                  {dict.account.memberSinceLabel}
                </p>
                <p className="mt-2 font-bold text-emerald-950">{joinedLabel}</p>
              </div>

              <div className="rounded-2xl bg-[#f8f7f2] p-4">
                <p className="text-xs font-medium text-stone-500">
                  {dict.account.preferredLanguageLabel}
                </p>
                <div className="mt-2">
                  <LanguageSelector variant="compact" />
                </div>
                <p className="mt-1.5 text-[11px] text-stone-500">
                  {dict.account.languageSavedNote}
                </p>
              </div>
            </div>
          </section>

          {/* Featured card */}
          <section className="relative flex min-h-64 flex-col justify-between overflow-hidden rounded-3xl bg-gradient-to-br from-[#f9e7a6] via-[#f6d97b] to-[#e8b84e] p-6 shadow-sm sm:p-8">
            <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full border border-amber-900/15" />
            <div className="pointer-events-none absolute -bottom-16 right-20 h-48 w-48 rounded-full border border-amber-900/15" />

            <div className="relative">
              <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-amber-950/70">
                {dict.account.featuredEyebrow}
              </p>
              <h3 className="mt-3 max-w-sm text-2xl font-black leading-tight text-emerald-950 sm:text-3xl">
                {dict.account.featuredTitle}
              </h3>
              <p className="mt-3 max-w-sm text-sm leading-6 text-emerald-950/75">
                {dict.account.featuredBody}
              </p>
            </div>

            <Link
              href="/shop"
              className="relative mt-6 inline-flex w-fit items-center gap-2 rounded-full bg-emerald-950 px-5 py-3 text-sm font-bold text-white transition hover:bg-emerald-800"
            >
              {dict.account.featuredCta} <span>→</span>
            </Link>
          </section>
        </div>

        {/* Quick Actions */}
        <div className="mt-10">
          <h2 className="text-xl font-black text-emerald-950 sm:text-2xl">
            {dict.account.quickActionsTitle}
          </h2>
          <p className="mt-2 text-sm text-stone-600">
            {dict.account.quickActionsSubtitle}
          </p>

          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Link
              href="/orders"
              className="group rounded-3xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
            >
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-50 text-2xl">
                📦
              </div>
              <h3 className="mt-4 font-extrabold text-emerald-950">
                {dict.account.actionOrdersTitle}
              </h3>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                {dict.account.actionOrdersBody}
              </p>
              <p className="mt-4 text-sm font-bold text-emerald-800 group-hover:underline">
                {dict.account.actionOrdersCta} →
              </p>
            </Link>

            <Link
              href="/cart"
              className="group rounded-3xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
            >
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-2xl">
                🛒
              </div>
              <h3 className="mt-4 font-extrabold text-emerald-950">
                {dict.account.actionCartTitle}
              </h3>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                {dict.account.actionCartBody}
              </p>
              <p className="mt-4 text-sm font-bold text-emerald-800 group-hover:underline">
                {dict.account.actionCartCta} →
              </p>
            </Link>

            <Link
              href="/checkout"
              className="group rounded-3xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
            >
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-orange-50 text-2xl">
                📍
              </div>
              <h3 className="mt-4 font-extrabold text-emerald-950">
                {dict.account.actionCheckoutTitle}
              </h3>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                {dict.account.actionCheckoutBody}
              </p>
              <p className="mt-4 text-sm font-bold text-emerald-800 group-hover:underline">
                {dict.account.actionCheckoutCta} →
              </p>
            </Link>

            <Link
              href="/shop"
              className="group rounded-3xl border border-stone-200 bg-white p-5 shadow-sm transition hover:-translate-y-1 hover:border-emerald-300 hover:shadow-lg"
            >
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-2xl">
                🎁
              </div>
              <h3 className="mt-4 font-extrabold text-emerald-950">
                {dict.account.actionGiftsTitle}
              </h3>
              <p className="mt-2 text-sm leading-6 text-stone-600">
                {dict.account.actionGiftsBody}
              </p>
              <p className="mt-4 text-sm font-bold text-emerald-800 group-hover:underline">
                {dict.account.actionGiftsCta} →
              </p>
            </Link>
          </div>
        </div>

        {/* Referral Programme & Store Credit Rewards Wallet */}
        <section id="rewards-wallet" className="mt-10">
          <ReferralRewardsPanel mode="customer" />
        </section>

        {/* Saved Addresses (Add / Edit / Set Default / Delete + Indian State & District) */}
        <section
          id="saved-addresses"
          className="mt-10 rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-emerald-950 sm:text-2xl">
                {dict.account.savedAddressesTitle}
              </h2>
              <p className="mt-1 text-sm text-stone-600">
                {dict.account.savedAddressesSubtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (showAddForm) {
                  resetAddressForm();
                } else {
                  setEditingAddressId(null);
                  setShowAddForm(true);
                }
              }}
              className="rounded-full bg-emerald-950 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-800 sm:text-sm"
            >
              {showAddForm
                ? dict.common.cancel
                : `+ ${dict.account.addAddressButton}`}
            </button>
          </div>

          {addrStatus && (
            <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
              {addrStatus}
            </p>
          )}

          {showAddForm && (
            <form
              onSubmit={handleSaveAddress}
              className="mt-5 grid gap-4 rounded-2xl border border-stone-200 bg-[#f8f7f2] p-4 sm:grid-cols-2"
            >
              <p className="text-sm font-extrabold text-emerald-950 sm:col-span-2">
                {editingAddressId
                  ? "Edit Delivery Address"
                  : "Add New Delivery Address"}
              </p>
              <input
                type="text"
                value={addrLabel}
                onChange={(e) => setAddrLabel(e.target.value)}
                placeholder={dict.account.addressLabelField}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                required
              />
              <input
                type="text"
                value={addrName}
                onChange={(e) => setAddrName(e.target.value)}
                placeholder={dict.checkout.fullNamePlaceholder}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                required
              />
              <input
                type="tel"
                inputMode="numeric"
                maxLength={10}
                value={addrMobile}
                onChange={(e) =>
                  setAddrMobile(e.target.value.replace(/\D/g, "").slice(0, 10))
                }
                placeholder={dict.checkout.mobilePlaceholder}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                required
              />
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={addrPin}
                onChange={(e) =>
                  setAddrPin(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder={dict.checkout.pincodePlaceholder}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                required
              />
              <input
                type="text"
                value={addrLine}
                onChange={(e) => setAddrLine(e.target.value)}
                placeholder={dict.checkout.addressPlaceholder}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm sm:col-span-2"
                required
              />
              <select
                value={addrState}
                onChange={(e) => {
                  setAddrState(e.target.value);
                  setAddrDistrict("");
                }}
                aria-label={dict.checkout.stateLabel}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                required
              >
                <option value="">Select Indian State / UT</option>
                {addrState &&
                  !INDIAN_STATES_AND_UTS.some((s) => s.name === addrState) && (
                    <option value={addrState}>{addrState}</option>
                  )}
                <optgroup label="States">
                  {INDIAN_STATES_AND_UTS.filter((s) => s.type === "state").map(
                    (st) => (
                      <option key={st.code} value={st.name}>
                        {st.name}
                      </option>
                    )
                  )}
                </optgroup>
                <optgroup label="Union Territories">
                  {INDIAN_STATES_AND_UTS.filter((s) => s.type === "ut").map(
                    (ut) => (
                      <option key={ut.code} value={ut.name}>
                        {ut.name}
                      </option>
                    )
                  )}
                </optgroup>
              </select>

              {availableDistricts.length > 0 ? (
                <select
                  value={addrDistrict}
                  onChange={(e) => setAddrDistrict(e.target.value)}
                  aria-label="District"
                  className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                >
                  <option value="">Select District (Optional)</option>
                  {addrDistrict &&
                    !availableDistricts.includes(addrDistrict) && (
                      <option value={addrDistrict}>{addrDistrict}</option>
                    )}
                  {availableDistricts.map((dist) => (
                    <option key={dist} value={dist}>
                      {dist}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={addrDistrict}
                  onChange={(e) => setAddrDistrict(e.target.value)}
                  placeholder="District (Optional)"
                  className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                />
              )}

              <input
                type="text"
                value={addrCity}
                onChange={(e) => setAddrCity(e.target.value)}
                placeholder={dict.checkout.cityPlaceholder}
                className="rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm sm:col-span-2"
                required
              />
              <label className="flex items-center gap-2 text-sm font-medium text-stone-700 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={addrDefault}
                  onChange={(e) => setAddrDefault(e.target.checked)}
                />
                {dict.account.setAsDefault}
              </label>
              <div className="flex flex-wrap gap-3 sm:col-span-2">
                <button
                  type="submit"
                  disabled={savingAddr}
                  className="rounded-full bg-emerald-900 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
                >
                  {savingAddr
                    ? dict.common.saving
                    : editingAddressId
                      ? "Update Address"
                      : dict.common.save}
                </button>
                <button
                  type="button"
                  onClick={resetAddressForm}
                  className="rounded-full border border-stone-300 px-5 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-100"
                >
                  {dict.common.cancel}
                </button>
              </div>
            </form>
          )}

          {addressesLoading ? (
            <p className="mt-5 text-sm text-stone-500">{dict.common.loading}</p>
          ) : addresses.length === 0 ? (
            <p className="mt-5 text-sm text-stone-600">
              {dict.account.noSavedAddresses}
            </p>
          ) : (
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {addresses.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col justify-between rounded-2xl border border-stone-200 bg-[#f8f7f2] p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-extrabold text-emerald-950">
                        {entry.label}
                      </span>
                      {entry.is_default && (
                        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                          {dict.checkout.defaultBadge}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-sm font-semibold text-stone-800">
                      {entry.customer_name} · {entry.customer_mobile}
                    </p>
                    <p className="mt-1 text-sm text-stone-600">
                      {entry.address}, {entry.city}, {entry.state} —{" "}
                      {entry.pincode}
                    </p>
                  </div>
                  {entry.source === "saved" && (
                    <div className="mt-3 flex flex-wrap items-center justify-end gap-3 border-t border-stone-200/70 pt-2.5">
                      {!entry.is_default && (
                        <button
                          type="button"
                          onClick={() => void handleSetDefaultAddress(entry)}
                          className="text-xs font-bold text-emerald-800 hover:underline"
                        >
                          Set as Default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEditAddress(entry)}
                        className="text-xs font-bold text-amber-800 hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteAddress(entry.id)}
                        className="text-xs font-bold text-rose-700 hover:underline"
                      >
                        {dict.account.deleteAddress}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Customer Support Tickets */}
        <section
          id="support-tickets"
          className="mt-10 rounded-3xl border border-stone-200 bg-white p-5 shadow-sm sm:p-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-emerald-950 sm:text-2xl">
                Support &amp; Help Tickets
              </h2>
              <p className="mt-1 text-sm text-stone-600">
                Raise an order, shipping, or refund inquiry and track responses from our Madugula team.
              </p>
            </div>
            {!ticketsMigrationPending && (
              <button
                type="button"
                onClick={() => {
                  setShowTicketForm((open) => !open);
                  setTicketStatus("");
                }}
                className="rounded-full bg-emerald-950 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-800 sm:text-sm"
              >
                {showTicketForm ? dict.common.cancel : "+ New Support Ticket"}
              </button>
            )}
          </div>

          {ticketStatus && (
            <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">
              {ticketStatus}
            </p>
          )}

          {showTicketForm && !ticketsMigrationPending && (
            <form
              onSubmit={handleCreateTicket}
              className="mt-5 grid gap-4 rounded-2xl border border-stone-200 bg-[#f8f7f2] p-4 sm:grid-cols-2"
            >
              <div>
                <label
                  htmlFor="ticket-category"
                  className="mb-1 block text-xs font-bold text-stone-700"
                >
                  Category
                </label>
                <select
                  id="ticket-category"
                  value={ticketCategory}
                  onChange={(e) => setTicketCategory(e.target.value)}
                  className="w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                >
                  <option value="order_issue">Order Issue</option>
                  <option value="shipping_delay">Shipping / Delivery</option>
                  <option value="refund_request">Refund / Payment</option>
                  <option value="product_quality">Product Quality</option>
                  <option value="account_help">Account Help</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="ticket-order-id"
                  className="mb-1 block text-xs font-bold text-stone-700"
                >
                  Order ID (Optional)
                </label>
                <input
                  id="ticket-order-id"
                  type="text"
                  value={ticketOrderId}
                  onChange={(e) => setTicketOrderId(e.target.value)}
                  placeholder="e.g. 1042"
                  className="w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="ticket-subject"
                  className="mb-1 block text-xs font-bold text-stone-700"
                >
                  Subject
                </label>
                <input
                  id="ticket-subject"
                  type="text"
                  required
                  minLength={3}
                  maxLength={140}
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  placeholder="Brief summary of your question"
                  className="w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="ticket-description"
                  className="mb-1 block text-xs font-bold text-stone-700"
                >
                  Details
                </label>
                <textarea
                  id="ticket-description"
                  required
                  minLength={10}
                  maxLength={2000}
                  rows={4}
                  value={ticketDescription}
                  onChange={(e) => setTicketDescription(e.target.value)}
                  placeholder="Please describe how we can help you..."
                  className="w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={submittingTicket}
                  className="rounded-full bg-emerald-900 px-6 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-60"
                >
                  {submittingTicket ? "Submitting..." : "Submit Ticket"}
                </button>
              </div>
            </form>
          )}

          {ticketsLoading ? (
            <p className="mt-5 text-sm text-stone-500">{dict.common.loading}</p>
          ) : ticketsMigrationPending ? (
            <p className="mt-5 text-sm text-stone-600">
              Online support tickets are being prepared. You can reach our team directly via{" "}
              <Link href="/contact" className="font-bold text-emerald-800 underline">
                Contact Us
              </Link>
              .
            </p>
          ) : tickets.length === 0 ? (
            <p className="mt-5 text-sm text-stone-600">
              You have no support tickets yet. Need help with an order? Click &ldquo;+ New Support Ticket&rdquo; above.
            </p>
          ) : (
            <div className="mt-5 space-y-4">
              {tickets.map((ticket) => {
                const isClosed =
                  ticket.status === "closed" || ticket.status === "resolved";
                return (
                  <article
                    key={ticket.id}
                    className="rounded-2xl border border-stone-200 bg-[#f8f7f2] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-bold text-emerald-800">
                          {ticket.ticket_number}
                        </span>
                        {ticket.order_id && (
                          <span className="ml-2 text-xs text-stone-500">
                            · Order #{ticket.order_id}
                          </span>
                        )}
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                          isClosed
                            ? "bg-stone-200 text-stone-700"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {ticket.status.replaceAll("_", " ")}
                      </span>
                    </div>

                    <h3 className="mt-2 text-sm font-extrabold text-emerald-950">
                      {ticket.subject}
                    </h3>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-stone-600">
                      {ticket.description}
                    </p>
                    <p className="mt-2 text-xs text-stone-500">
                      Created {formatDate(ticket.created_at)}
                    </p>

                    {!isClosed && (
                      <div className="mt-3 flex flex-col gap-2 border-t border-stone-200/70 pt-3 sm:flex-row">
                        <input
                          type="text"
                          value={replyDrafts[ticket.id] || ""}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [ticket.id]: e.target.value,
                            }))
                          }
                          placeholder="Add a follow-up message..."
                          className="flex-1 rounded-xl border border-stone-300 bg-white px-3.5 py-2 text-xs"
                        />
                        <button
                          type="button"
                          disabled={
                            replyBusyId === ticket.id ||
                            String(replyDrafts[ticket.id] || "").trim().length < 2
                          }
                          onClick={() => void handleTicketReply(ticket.id)}
                          className="rounded-xl bg-emerald-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                        >
                          {replyBusyId === ticket.id ? "Sending..." : "Send Reply"}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Help section */}
        <section className="mt-10 flex flex-col justify-between gap-5 rounded-3xl border border-emerald-100 bg-emerald-50/70 p-6 sm:flex-row sm:items-center sm:p-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-700">
              {dict.account.helpEyebrow}
            </p>
            <h2 className="mt-2 text-xl font-black text-emerald-950">
              {dict.account.helpTitle}
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-stone-600">
              {dict.account.helpBody}
            </p>
          </div>

          <Link
            href="/contact"
            className="inline-flex shrink-0 items-center justify-center rounded-full border border-emerald-900/20 bg-white px-5 py-3 text-sm font-bold text-emerald-950 transition hover:bg-emerald-100"
          >
            {dict.nav.contact}
          </Link>
        </section>
      </section>

      <SiteFooter />

      <style jsx global>{`
        .customer-account[data-theme="dark"] {
          background: #081311 !important;
          color: #e6f4ee !important;
        }

        .customer-account[data-theme="dark"] [class*="bg-[#f8f7f2]"],
        .customer-account[data-theme="dark"] [class*="bg-white"],
        .customer-account[data-theme="dark"] [class*="bg-stone-50"],
        .customer-account[data-theme="dark"] [class*="bg-emerald-50"] {
          background-color: #12211d !important;
        }

        .customer-account[data-theme="dark"] [class*="border-stone-200"],
        .customer-account[data-theme="dark"] [class*="border-stone-100"],
        .customer-account[data-theme="dark"] [class*="border-emerald-100"] {
          border-color: #29463b !important;
        }

        .customer-account[data-theme="dark"] [class*="text-[#18372b]"],
        .customer-account[data-theme="dark"] [class*="text-emerald-950"],
        .customer-account[data-theme="dark"] [class*="text-emerald-900"],
        .customer-account[data-theme="dark"] [class*="text-stone-800"] {
          color: #e6f4ee !important;
        }

        .customer-account[data-theme="dark"] [class*="text-stone-600"],
        .customer-account[data-theme="dark"] [class*="text-stone-500"],
        .customer-account[data-theme="dark"] [class*="text-stone-400"] {
          color: #a9c0b6 !important;
        }

        .customer-account[data-theme="dark"] [class*="text-emerald-700"],
        .customer-account[data-theme="dark"] [class*="text-emerald-800"] {
          color: #6ee7b7 !important;
        }

        .customer-account[data-theme="dark"] [class*="bg-emerald-950"] {
          background-color: #031d16 !important;
        }

        .customer-account[data-theme="dark"] footer {
          border-color: #29463b !important;
        }

        .customer-account[data-theme="dark"] .shadow-sm {
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.22) !important;
        }

        @media (max-width: 420px) {
          .customer-account header a,
          .customer-account header button {
            font-size: 11px;
          }
        }
      `}</style>
    </main>
  );
}
