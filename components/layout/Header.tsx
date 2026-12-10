"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  ChevronRight,
  LogOut,
  MapPin,
  Package,
  RefreshCw,
  User,
} from "lucide-react";
import { useCart } from "@/hooks/useCart";
import { useLanguage } from "@/components/i18n/LanguageProvider";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  buildLoginRedirectUrl,
  getHeaderMenuMode,
} from "@/lib/auth-helpers";
import LanguageSelector from "@/components/i18n/LanguageSelector";
import ThemeToggle from "@/components/theme/ThemeToggle";

const WHATSAPP_NUMBER = "918328284650";
const PHONE_NUMBER = "+918499899868";

const INSTAGRAM_URL =
  "https://www.instagram.com/swamy_darling0909?cplk=MThkZmQzNnpxNGlpbg==";
const FACEBOOK_URL = "https://www.facebook.com/share/1ZBniFzaQH/";

const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(
  "Hello Swamy Foods! I would like to know more about Madugula Halwa."
)}`;

function WhatsAppIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.5 3.5A11.8 11.8 0 0 0 2 17.7L.5 23.5l6-1.5A11.8 11.8 0 0 0 20.5 3.5ZM12 21a9 9 0 0 1-4.6-1.3l-.4-.2-3.6.9 1-3.5-.3-.4A9 9 0 1 1 12 21Zm5-6.8c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.2l-.9 1.1c-.2.2-.3.2-.6.1-1.7-.8-2.8-1.5-3.9-3.4-.3-.5.3-.5.8-1.5.1-.2 0-.4 0-.6l-.9-2.2c-.2-.5-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.1 1.1-1.1 2.6s1.1 3 1.3 3.2c.1.2 2.2 3.5 5.4 4.8 2 .9 2.8 1 3.8.8.6-.1 1.7-.7 2-1.4.2-.7.2-1.3.2-1.4-.1-.1-.3-.2-.6-.3Z" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m16 16 5 5" />
    </svg>
  );
}

function CartIcon() {
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM5.2 5l.4 2h14.1l-2 7.2a2 2 0 0 1-1.9 1.5H8a2 2 0 0 1-2-1.6L3.7 3H1V1h4.3l.7 4Zm1.1 4 .9 4.6c0 .1.1.1.2.1h7.9l1.3-4.7H6.3Z" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg width="25" height="25" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z" />
    </svg>
  );
}

function PhoneIcon({ size = 19 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.35 1.9.7 2.79a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.89.35 1.83.58 2.79.7A2 2 0 0 1 22 16.92Z" />
    </svg>
  );
}

function SocialIcon({
  type,
  size = 19,
}: {
  type: "instagram" | "facebook";
  size?: number;
}) {
  if (type === "instagram") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13.4 21v-8.2h2.76l.41-3.2H13.4V7.56c0-.93.26-1.56 1.6-1.56h1.7V3.14C15.88 3.05 15.06 3 14.1 3c-2.65 0-4.46 1.62-4.46 4.6v2H6.8v3.2h2.84V21h3.76Z" />
    </svg>
  );
}

export default function Header() {
  const { cartCount } = useCart();
  const { dict } = useLanguage();
  const {
    initialized,
    loading,
    roleResolved,
    isAuthenticated,
    role,
    isActive,
    displayName,
    user,
    getValidAccessToken,
    refreshAuth,
    logout,
  } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const [search, setSearch] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [dropdownPos, setDropdownPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const accountDropdownRef = useRef<HTMLDivElement | null>(null);
  const accountTriggerRef = useRef<HTMLButtonElement | null>(null);
  const accountMenuPortalRef = useRef<HTMLDivElement | null>(null);
  const searchInProgress = useRef(false);

  const menuMode =
    initialized && !loading
      ? getHeaderMenuMode({
          isAuthenticated,
          role: roleResolved ? role : null,
          isActive,
        })
      : "guest";

  const loginHref = buildLoginRedirectUrl(pathname, "/login");

  const updateDropdownPosition = useCallback(() => {
    if (typeof window === "undefined" || !accountTriggerRef.current) return;
    const rect = accountTriggerRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const margin = 8;
    const menuWidth = Math.min(256, Math.max(220, viewportW - margin * 2));
    const rawLeft = rect.right - menuWidth;
    const left = Math.max(
      margin,
      Math.min(rawLeft, viewportW - menuWidth - margin)
    );
    const spaceBelow = viewportH - rect.bottom - margin * 2;
    const spaceAbove = rect.top - margin * 2;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const top = openUpward
      ? Math.max(margin, rect.top - Math.min(340, spaceAbove) - 8)
      : Math.max(margin, rect.bottom + 8);
    const maxHeight = Math.max(
      180,
      openUpward ? rect.top - top - 8 : viewportH - top - margin
    );
    setDropdownPos({ top, left, width: menuWidth, maxHeight });
  }, []);

  const toggleAccountMenu = useCallback(() => {
    const next = !accountMenuOpen;
    if (next) {
      updateDropdownPosition();
    }
    setAccountMenuOpen(next);
  }, [accountMenuOpen, updateDropdownPosition]);

  useEffect(() => {
    function handleDocumentClick(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      const insideTrigger = accountDropdownRef.current?.contains(target);
      const insidePortal = accountMenuPortalRef.current?.contains(target);
      if (!insideTrigger && !insidePortal) {
        setAccountMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
        setMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleDocumentClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleDocumentClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!accountMenuOpen) return;
    window.addEventListener("resize", updateDropdownPosition);
    window.addEventListener("scroll", updateDropdownPosition, {
      passive: true,
      capture: true,
    });
    return () => {
      window.removeEventListener("resize", updateDropdownPosition);
      window.removeEventListener("scroll", updateDropdownPosition, true);
    };
  }, [accountMenuOpen, updateDropdownPosition]);

  async function handleLogout(redirectTo = "/") {
    setAccountMenuOpen(false);
    setMenuOpen(false);
    await logout();
    router.replace(redirectTo);
    router.refresh();
  }

  async function submitSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const term = search.trim();
    if (!term || searchInProgress.current) return;

    searchInProgress.current = true;
    setIsSearching(true);

    try {
      const token = await getValidAccessToken();

      await fetch("/api/analytics/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          event_type: "search",
          search_term: term,
          route: "/shop",
        }),
      });
    } catch (error) {
      console.error("Search analytics request failed:", error);
    } finally {
      router.push(`/shop?q=${encodeURIComponent(term)}`);
      searchInProgress.current = false;
      setIsSearching(false);
    }
  }

  return (
    <>
      <style jsx global>{`
        .sf-header {
          position: relative;
          z-index: 40;
          color: #073c2c;
          background: #fffaf0;
          font-family: var(--font-sans-body), "Plus Jakarta Sans", system-ui, sans-serif;
        }

        .sf-header-top {
          z-index: 65;
        }

        .sf-header-trust {
          z-index: 20;
        }

        .sf-promo {
          border-bottom: 2px solid #e9b52e;
          color: #fff9e9;
          background: linear-gradient(105deg, #003c2b, #00513a, #003423);
        }

        .sf-promo-inner {
          display: grid;
          grid-template-columns: 1fr 1fr auto 1fr 1fr;
          align-items: center;
          gap: 16px;
          max-width: 1600px;
          min-height: 74px;
          margin: auto;
          padding: 10px 24px;
        }

        .sf-promo-item {
          display: flex;
          align-items: center;
          gap: 10px;
          min-width: 0;
        }

        .sf-promo-icon {
          font-size: 28px;
        }

        .sf-promo-item strong,
        .sf-promo-item small {
          display: block;
        }

        .sf-promo-item strong {
          font-size: 13px;
          font-weight: 900;
        }

        .sf-promo-item small {
          margin-top: 4px;
          color: #f9e9c8;
          font-size: 11px;
        }

        .sf-offer {
          display: flex;
          align-items: center;
          gap: 9px;
          padding: 12px 17px;
          border: 1px solid #ffdb5c;
          border-radius: 13px;
          color: #073c2c;
          background: linear-gradient(135deg, #ffe58a, #ffb900);
          text-decoration: none;
          transition: transform 0.2s ease, box-shadow 0.2s ease;
        }

        .sf-offer:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 18px #ffbd3340;
        }

        .sf-offer strong,
        .sf-offer small {
          display: block;
        }

        .sf-offer strong {
          font-size: 13px;
          font-weight: 900;
        }

        .sf-offer small {
          margin-top: 3px;
          font-size: 10px;
        }

        .sf-main {
          position: relative;
          overflow: visible;
          z-index: 45;
          border-bottom: 1px solid #e5c27c;
          background: linear-gradient(100deg, #fffdf5, #fff4dd);
        }

        .sf-main-inner {
          position: relative;
          z-index: 1;
          display: grid;
          grid-template-columns: minmax(320px, 1.15fr) minmax(240px, 1.05fr) auto auto auto;
          align-items: center;
          gap: 15px;
          max-width: 1600px;
          min-height: 156px;
          margin: auto;
          padding: 20px 25px;
        }

        .sf-brand {
          display: flex;
          align-items: center;
          gap: 13px;
          min-width: 0;
          color: inherit;
          text-decoration: none;
        }

        .sf-logo-frame {
          display: grid;
          flex: 0 0 94px;
          width: 94px;
          height: 94px;
          overflow: hidden;
          place-items: center;
          border: 2px solid #cfa53d;
          border-radius: 15px;
          background: #003d2d;
          box-shadow: 0 4px 12px #3c260b20;
        }

        .sf-logo-image {
          width: 100%;
          height: 100%;
          object-fit: contain;
        }

        .sf-brand-copy {
          display: block;
          min-width: 0;
        }

        .sf-kicker {
          display: block;
          margin-bottom: 5px;
          color: #a84b0b;
          font-size: 10px;
          font-weight: 900;
          letter-spacing: 3px;
        }

        .sf-brand-name {
          display: block;
          color: #064531;
          font-family: var(--font-display), "Playfair Display", Georgia, serif;
          font-size: clamp(24px, 2.5vw, 38px);
          font-weight: 900;
          line-height: 1.08;
        }

        .sf-subtitle {
          display: block;
          margin-top: 7px;
          color: #654a30;
          font-size: 12px;
          line-height: 1.5;
        }

        .sf-motto {
          display: block;
          margin-top: 10px;
          color: #0a553c;
          font-family: Georgia, "Times New Roman", serif;
          font-size: 10px;
          font-weight: 900;
          letter-spacing: 1.5px;
        }

        .sf-search {
          display: flex;
          min-width: 0;
          min-height: 50px;
          overflow: hidden;
          border: 1px solid #ded5c7;
          border-radius: 999px;
          background: white;
          box-shadow: 0 4px 14px #49311412;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }

        .sf-search:focus-within {
          border-color: #0c6a4b;
          box-shadow: 0 0 0 3px #0c6a4b1f;
        }

        .sf-search-icon {
          display: grid;
          flex: 0 0 42px;
          place-items: center;
          color: #07513a;
        }

        .sf-search input {
          width: 100%;
          min-width: 0;
          border: 0;
          outline: none;
          background: transparent;
          font-size: 12px;
        }

        .sf-search button {
          min-width: 85px;
          padding: 0 15px;
          border: 0;
          border-radius: 999px;
          color: white;
          background: #07513a;
          cursor: pointer;
          font-weight: 800;
          transition: background 0.2s ease;
        }

        .sf-search button:hover {
          background: #08724f;
        }

        .sf-search button:disabled {
          cursor: wait;
          opacity: 0.6;
        }

        .sf-lang-desktop {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          flex-wrap: wrap;
        }

        .sf-lang-mobile {
          display: none;
        }

        /* PREMIUM LOGIN BUTTON */

        .sf-login {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 5px;
          color: #064531;
          font-size: 12px;
          font-weight: 800;
          text-decoration: none;
          transition: color 0.25s ease;
        }

        .sf-login-icon {
          position: relative;
          display: grid;
          width: 48px;
          height: 48px;
          place-items: center;
          border: 1px solid #c9a34a;
          border-radius: 50%;
          color: #064531;
          background: linear-gradient(145deg, #ffffff, #fff3d0);
          box-shadow: 0 3px 12px #0000000d;
          transform: translateZ(0);
          animation: sf-login-gold-glow 2.8s ease-in-out infinite;
          transition:
            background 0.25s ease,
            border-color 0.25s ease,
            transform 0.25s ease;
        }

        .sf-login-icon::before {
          position: absolute;
          inset: -5px;
          border: 1px solid #d5ad45;
          border-radius: 50%;
          content: "";
          opacity: 0;
          transform: scale(0.85);
          animation: sf-login-orbit-ring 3.4s ease-out infinite;
          pointer-events: none;
        }

        .sf-login-icon svg {
          transform-style: preserve-3d;
          animation: sf-login-globe-spin 4s ease-in-out infinite;
        }

        .sf-login:hover {
          color: #a66b00;
        }

        .sf-login:hover .sf-login-icon {
          transform: translateY(-3px) scale(1.06);
          border-color: #d5a32a;
          background: linear-gradient(145deg, #fff0b0, #ffcf47);
        }

        .sf-auth-guest {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .sf-register-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 38px;
          padding: 0 14px;
          border: 1px solid #07513a;
          border-radius: 999px;
          color: #064531;
          background: white;
          font-size: 12px;
          font-weight: 800;
          text-decoration: none;
          white-space: nowrap;
          transition: background 0.2s ease, color 0.2s ease, transform 0.2s ease;
        }

        .sf-register-btn:hover {
          background: #07513a;
          color: white;
          transform: translateY(-1px);
        }

        .sf-account-wrap {
          position: relative;
        }

        .sf-account-trigger {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          min-height: 46px;
          max-width: 240px;
          padding: 4px 12px 4px 6px;
          border: 1px solid #c9a34a;
          border-radius: 999px;
          color: #064531;
          background: linear-gradient(145deg, #ffffff, #fff3d0);
          box-shadow: 0 3px 12px #0000000d;
          cursor: pointer;
          font-size: 12px;
          font-weight: 800;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }

        .sf-account-trigger:hover {
          border-color: #07513a;
          box-shadow: 0 4px 14px #0645311c;
        }

        .sf-account-avatar {
          display: grid;
          flex-shrink: 0;
          width: 34px;
          height: 34px;
          place-items: center;
          border-radius: 50%;
          color: #ffe38a;
          background: #064531;
          font-size: 13px;
          font-weight: 900;
        }

        .sf-account-meta {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          min-width: 0;
          text-align: left;
        }

        .sf-account-role-tag {
          color: #9a5b00;
          font-size: 9px;
          font-weight: 900;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          line-height: 1.1;
        }

        .sf-account-name {
          max-width: 145px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          color: #064531;
          font-size: 12px;
          font-weight: 900;
          line-height: 1.25;
        }

        .sf-account-chevron {
          flex-shrink: 0;
          color: #064531;
          font-size: 11px;
        }

        .sf-account-dropdown {
          position: fixed;
          z-index: 200;
          min-width: 235px;
          max-width: calc(100vw - 16px);
          overflow-y: auto;
          overscroll-behavior: contain;
          padding: 8px;
          border: 1px solid #e2c583;
          border-radius: 16px;
          background: #fffdf7;
          box-shadow: 0 20px 48px rgba(4, 42, 30, 0.28);
          pointer-events: auto;
        }

        .sf-account-dropdown-head {
          padding: 8px 10px 10px;
          margin-bottom: 6px;
          border-bottom: 1px solid #efe1bd;
        }

        .sf-account-dropdown-head strong {
          display: block;
          color: #064531;
          font-size: 13px;
          font-weight: 900;
          word-break: break-word;
        }

        .sf-account-dropdown-head small {
          display: block;
          margin-top: 2px;
          color: #6b5a42;
          font-size: 11px;
          word-break: break-all;
        }

        .sf-dropdown-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          width: 100%;
          min-height: 40px;
          padding: 9px 11px;
          border: 0;
          border-radius: 10px;
          color: #073c2c;
          background: transparent;
          cursor: pointer;
          font-size: 13px;
          font-weight: 700;
          text-align: left;
          text-decoration: none;
          transition: background 0.15s ease;
        }

        .sf-dropdown-item-label {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          min-width: 0;
        }

        .sf-dropdown-item:hover {
          background: #f3ebd3;
        }

        .sf-dropdown-divider {
          height: 1px;
          margin: 6px 4px;
          background: #efe1bd;
        }

        .sf-dropdown-logout {
          color: #9f1239;
        }

        .sf-dropdown-logout:hover {
          background: #ffe4e6;
        }

        .sf-mobile-auth {
          display: none;
        }

        @keyframes sf-login-gold-glow {
          0%, 100% {
            box-shadow: 0 0 0 0 #d4a63000, 0 3px 12px #0000000d;
          }
          50% {
            box-shadow:
              0 0 0 5px #d4a63020,
              0 0 19px #d4a63070;
          }
        }

        @keyframes sf-login-globe-spin {
          0%, 72%, 100% {
            transform: rotateY(0deg);
          }
          86% {
            transform: rotateY(360deg);
          }
        }

        @keyframes sf-login-orbit-ring {
          0%, 65%, 100% {
            opacity: 0;
            transform: scale(0.85);
          }
          75% {
            opacity: 0.7;
          }
          92% {
            opacity: 0;
            transform: scale(1.3);
          }
        }

        /* PREMIUM CART BUTTON */

        .sf-cart {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          min-height: 46px;
          padding: 0 16px;
          border: 1px solid #f3ae00;
          border-radius: 999px;
          color: #123a27;
          background: linear-gradient(135deg, #ffcb25, #ffa600);
          box-shadow: 0 4px 10px #9e63001f;
          font-size: 13px;
          font-weight: 900;
          text-decoration: none;
          white-space: nowrap;
          animation: sf-cart-float 2.5s ease-in-out infinite;
          transition:
            box-shadow 0.25s ease,
            background 0.25s ease,
            transform 0.25s ease;
        }

        .sf-cart svg {
          transform-origin: center;
          transition: transform 0.25s ease;
        }

        .sf-cart:hover {
          box-shadow: 0 0 18px #ffb90073;
          background: linear-gradient(135deg, #ffdc55, #ffb900);
        }

        .sf-cart:hover svg {
          transform: rotate(-10deg) scale(1.1);
        }

        @keyframes sf-cart-float {
          0%, 100% {
            transform: translateY(0);
          }
          50% {
            transform: translateY(-2px);
          }
        }

        /* NAVIGATION */

        .sf-nav {
          position: sticky;
          top: 0;
          z-index: 44;
          border-bottom: 3px solid #e9b52e;
          color: #fff9ed;
          background: linear-gradient(100deg, #003c2a, #004832, #003725);
          box-shadow: 0 8px 24px rgba(0, 34, 24, 0.22);
        }

        .sf-nav-inner {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 10px;
          max-width: 1600px;
          margin: auto;
          padding: 10px 24px;
        }

        .sf-nav-links,
        .sf-social-links {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
        }

        .sf-nav-link {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 38px;
          padding: 0 11px;
          border-radius: 999px;
          color: #fff9ed;
          font-size: 12px;
          font-weight: 800;
          text-decoration: none;
          white-space: nowrap;
          flex-shrink: 0;
          transition: background 0.2s ease, color 0.2s ease;
        }

        .sf-nav-link:hover {
          background: #ffffff18;
          color: #ffe38a;
        }

        .sf-nav-link.active {
          color: #083e2d;
          background: linear-gradient(135deg, #ffe34d, #ffb600);
        }

        .sf-contact {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          min-height: 39px;
          padding: 0 13px;
          border: 1px solid #ffffffa8;
          border-radius: 999px;
          color: white;
          font-size: 11px;
          font-weight: 900;
          text-decoration: none;
          white-space: nowrap;
          transition: transform 0.2s ease, filter 0.2s ease;
        }

        .sf-contact:hover {
          transform: translateY(-2px);
          filter: brightness(1.08);
        }

        .sf-whatsapp {
          border-color: #16d779;
          background: linear-gradient(135deg, #13c96b, #008c50);
        }

        .sf-call {
          background: #ffffff0a;
        }

        .sf-instagram {
          border: 0;
          background: linear-gradient(110deg, #8b26e8, #f12892, #ff9d24);
        }

        .sf-facebook {
          border-color: #2981ff;
          background: linear-gradient(135deg, #2485ff, #0756cb);
        }

        .sf-menu {
          display: none;
          padding: 10px 13px;
          border: 1px solid #c5d5c9;
          border-radius: 9px;
          color: #064531;
          background: white;
          font-weight: 800;
        }

        /* TRUST STRIP */

        .sf-trust {
          border-bottom: 1px solid #e4bd70;
          background: linear-gradient(100deg, #fffdf5, #fff7e5, #fffdf5);
        }

        .sf-trust-inner {
          display: grid;
          grid-template-columns: repeat(5, minmax(0, 1fr));
          max-width: 1550px;
          margin: auto;
          padding: 15px 20px;
        }

        .sf-trust-item {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 9px;
          min-width: 0;
          padding: 8px 10px;
          border-right: 1px solid #e8c98c;
        }

        .sf-trust-item:last-child {
          border-right: 0;
        }

        .sf-trust-icon {
          display: grid;
          flex: 0 0 42px;
          width: 42px;
          height: 42px;
          place-items: center;
          border-radius: 50%;
          background: #fff0c2;
          font-size: 22px;
        }

        .sf-trust-copy strong,
        .sf-trust-copy small {
          display: block;
        }

        .sf-trust-copy strong {
          color: #064531;
          font-size: 11px;
          font-weight: 900;
        }

        .sf-trust-copy small {
          margin-top: 4px;
          color: #715a3e;
          font-size: 10px;
        }

        /* FLOATING CONTACT BUTTONS */

        .sf-floating {
          position: fixed;
          right: 16px;
          bottom: 20px;
          z-index: 45;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 9px;
        }

        .sf-floating a {
          display: grid;
          width: 42px;
          height: 42px;
          place-items: center;
          border: 2px solid white;
          border-radius: 50%;
          color: white;
          box-shadow: 0 4px 14px #0003;
          transition: transform 0.2s ease;
        }

        .sf-floating a:hover {
          transform: scale(1.1);
        }

        .sf-floating .sf-float-wa {
          width: 53px;
          height: 53px;
          background: #0cbd65;
        }

        .sf-float-call {
          background: #07513a;
        }

        .sf-float-instagram {
          background: linear-gradient(135deg, #8b26e8, #f12892, #ff9d24);
        }

        .sf-float-facebook {
          background: #1877f2;
        }

        /* RESPONSIVE DESIGN */

        @media (max-width: 1300px) {
          .sf-promo-inner {
            grid-template-columns: 1fr auto 1fr;
          }

          .sf-promo-item.secondary {
            display: none;
          }

          .sf-main-inner {
            grid-template-columns: minmax(250px, 1fr) minmax(200px, 1fr) auto auto auto;
            gap: 12px;
            padding: 17px;
          }

          .sf-logo-frame {
            flex-basis: 75px;
            width: 75px;
            height: 75px;
          }

          .sf-brand {
            gap: 9px;
          }

          .sf-brand-name {
            font-size: clamp(22px, 2.5vw, 32px);
          }
        }

        @media (max-width: 950px) {
          .sf-main-inner {
            grid-template-columns: auto minmax(0, 1fr) auto;
          }

          .sf-brand {
            grid-column: 1 / -1;
          }

          .sf-search {
            grid-column: 1 / -1;
            grid-row: 2;
          }

          .sf-lang-desktop {
            grid-column: 1;
            grid-row: 3;
            justify-content: flex-start;
          }

          .sf-auth-slot {
            grid-column: 2;
            grid-row: 3;
            justify-self: end;
          }

          .sf-login {
            flex-direction: row;
          }

          .sf-cart {
            grid-column: 3;
            grid-row: 3;
          }

          .sf-nav-inner {
            align-items: stretch;
            flex-direction: column;
          }

          .sf-trust-inner {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }

          .sf-trust-item:nth-child(3) {
            border-right: 0;
          }

          .sf-trust-item:nth-child(n + 4) {
            border-top: 1px solid #e8c98c;
          }
        }

        @media (max-width: 600px) {
          .sf-promo-inner {
            grid-template-columns: 1fr auto;
            gap: 7px;
            min-height: 54px;
            padding: 7px 9px;
          }

          .sf-promo-item {
            gap: 6px;
          }

          .sf-promo-icon {
            font-size: 20px;
          }

          .sf-promo-item strong {
            font-size: 10px;
          }

          .sf-promo-item small {
            font-size: 9px;
          }

          .sf-promo-item.customer {
            display: none;
          }

          .sf-offer {
            gap: 5px;
            padding: 7px 9px;
          }

          .sf-offer strong {
            font-size: 9px;
          }

          .sf-offer small {
            font-size: 8px;
          }

          .sf-main-inner {
            gap: 10px;
            padding: 14px 10px;
          }

          .sf-brand {
            gap: 9px;
          }

          .sf-logo-frame {
            flex-basis: 65px;
            width: 65px;
            height: 65px;
            border-radius: 10px;
          }

          .sf-kicker {
            font-size: 8px;
            letter-spacing: 1.8px;
          }

          .sf-brand-name {
            font-size: clamp(20px, 6vw, 29px);
          }

          .sf-subtitle {
            font-size: 10px;
          }

          .sf-motto {
            margin-top: 6px;
            font-size: 8px;
            letter-spacing: 1px;
          }

          .sf-search {
            min-height: 43px;
          }

          .sf-search-icon {
            flex-basis: 32px;
          }

          .sf-search input {
            font-size: 11px;
          }

          .sf-search button {
            min-width: 68px;
            padding: 0 9px;
            font-size: 11px;
          }

          .sf-login-icon {
            width: 38px;
            height: 38px;
          }

          .sf-register-btn {
            display: none;
          }

          .sf-account-trigger {
            min-height: 39px;
            max-width: 170px;
            padding: 3px 10px 3px 4px;
          }

          .sf-account-avatar {
            width: 28px;
            height: 28px;
            font-size: 11px;
          }

          .sf-account-name {
            max-width: 96px;
            font-size: 11px;
          }

          .sf-cart {
            min-height: 39px;
            padding: 0 11px;
            font-size: 11px;
          }

          .sf-menu {
            display: block;
            width: 100%;
            text-align: left;
          }

          .sf-nav-links,
          .sf-social-links,
          .sf-lang-mobile,
          .sf-mobile-auth {
            display: none;
          }

          .sf-nav-links.is-open,
          .sf-social-links.is-open,
          .sf-mobile-auth.is-open {
            display: flex;
          }

          .sf-mobile-auth.is-open {
            flex-direction: column;
            gap: 6px;
            padding: 10px;
            border: 1px solid rgba(255, 227, 138, 0.3);
            border-radius: 12px;
            background: rgba(0, 38, 27, 0.72);
          }

          .sf-mobile-auth-user {
            padding: 4px 8px;
            color: #ffe38a;
            font-size: 12px;
            font-weight: 900;
          }

          .sf-lang-mobile.is-open {
            display: block;
          }

          .sf-nav-links {
            align-items: stretch;
            flex-direction: column;
          }

          .sf-nav-link {
            width: 100%;
          }

          .sf-social-links {
            gap: 6px;
          }

          .sf-contact {
            flex: 1 1 calc(50% - 6px);
            padding: 0 8px;
            font-size: 10px;
          }

          .sf-trust-inner {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            padding: 6px;
          }

          .sf-trust-item {
            justify-content: flex-start;
            min-height: 58px;
            padding: 6px;
            border-right: 0;
            border-bottom: 1px solid #eddbb7;
          }

          .sf-trust-item:nth-child(odd) {
            border-right: 1px solid #eddbb7;
          }

          .sf-trust-item:nth-child(3) {
            border-right: 0;
          }

          .sf-trust-item:last-child {
            grid-column: 1 / -1;
            border-bottom: 0;
          }

          .sf-trust-icon {
            flex-basis: 32px;
            width: 32px;
            height: 32px;
            font-size: 17px;
          }

          .sf-trust-copy strong {
            font-size: 10px;
          }

          .sf-trust-copy small {
            font-size: 9px;
          }

          .sf-floating {
            right: 8px;
            bottom: 10px;
            gap: 7px;
          }

          .sf-floating a {
            width: 35px;
            height: 35px;
          }

          .sf-floating .sf-float-wa {
            width: 45px;
            height: 45px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .sf-login-icon,
          .sf-login-icon::before,
          .sf-login-icon svg,
          .sf-cart {
            animation: none !important;
          }

          .sf-contact,
          .sf-floating a,
          .sf-login-icon {
            transition: none !important;
          }
        }
      `}</style>

      <div className="sf-header sf-header-top">
        {/* TOP PROMOTIONAL BAR */}
        <section className="sf-promo" aria-label={dict.common.brandFull}>
          <div className="sf-promo-inner">
            <div className="sf-promo-item">
              <span className="sf-promo-icon">🚚</span>
              <span>
                <strong>{dict.header.promoFreshTitle}</strong>
                <small>{dict.header.promoFreshSubtitle}</small>
              </span>
            </div>

            <div className="sf-promo-item secondary">
              <span className="sf-promo-icon">🌿</span>
              <span>
                <strong>{dict.header.promoPureTitle}</strong>
                <small>{dict.header.promoPureSubtitle}</small>
              </span>
            </div>

            <Link href="/shop" className="sf-offer">
              <span className="text-xl">🎁</span>
              <span>
                <strong>{dict.header.promoOfferTitle}</strong>
                <small>{dict.header.promoOfferSubtitle}</small>
              </span>
            </Link>

            <div className="sf-promo-item secondary">
              <span className="sf-promo-icon">🛡️</span>
              <span>
                <strong>{dict.header.promoSafeTitle}</strong>
                <small>{dict.header.promoSafeSubtitle}</small>
              </span>
            </div>

            <div className="sf-promo-item customer">
              <span className="sf-promo-icon">🎧</span>
              <span>
                <strong>{dict.header.promoSupportTitle}</strong>
                <small>
                  <a
                    href={WHATSAPP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "#ffda54" }}
                  >
                    +91 83282 84650
                  </a>
                </small>
              </span>
            </div>
          </div>
        </section>

        {/* MAIN BRAND, LOGO, SEARCH, LANGUAGE SELECTOR AND CART */}
        <section className="sf-main">
          <div className="sf-main-inner">
            <Link href="/" className="sf-brand" aria-label={dict.common.brandFull}>
              <span className="sf-logo-frame">
                <Image
                  src="/swamy-foods-logo.png"
                  alt={dict.common.brandFull}
                  width={240}
                  height={240}
                  priority
                  className="sf-logo-image"
                />
              </span>

              <span className="sf-brand-copy">
                <span className="sf-kicker">{dict.header.kicker}</span>
                <span className="sf-brand-name">{dict.common.brandSubName}</span>
                <span className="sf-subtitle">{dict.header.subtitle}</span>
                <span className="sf-motto">{dict.header.motto}</span>
              </span>
            </Link>

            <form className="sf-search" onSubmit={submitSearch}>
              <span className="sf-search-icon">
                <SearchIcon />
              </span>
              <input
                aria-label={dict.nav.searchButton}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={dict.nav.searchPlaceholder}
              />
              <button type="submit" disabled={isSearching || !search.trim()}>
                {isSearching ? dict.nav.searching : dict.nav.searchButton}
              </button>
            </form>

            <div className="sf-lang-desktop">
              <LanguageSelector variant="header" />
              <ThemeToggle variant="header" />
            </div>

            <div className="sf-auth-slot">
              {menuMode === "guest" ? (
                <div className="sf-auth-guest">
                  <Link href={loginHref} className="sf-login">
                    <span className="sf-login-icon">
                      <UserIcon />
                    </span>
                    <span>{dict.nav.login}</span>
                  </Link>
                  <Link href="/register" className="sf-register-btn">
                    {dict.nav.register}
                  </Link>
                </div>
              ) : (
                <div className="sf-account-wrap" ref={accountDropdownRef}>
                  <button
                    ref={accountTriggerRef}
                    type="button"
                    className="sf-account-trigger"
                    aria-expanded={accountMenuOpen}
                    aria-haspopup="menu"
                    aria-label={dict.nav.accountMenu}
                    title={
                      menuMode === "retail"
                        ? dict.nav.myAccount
                        : dict.nav.accountMenu
                    }
                    onClick={toggleAccountMenu}
                  >
                    <span className="sf-account-avatar" aria-hidden="true">
                      {(displayName || "U").charAt(0).toUpperCase()}
                    </span>
                    <span className="sf-account-meta">
                      {menuMode === "business_partner" && (
                        <span className="sf-account-role-tag">
                          {dict.auth.businessPartner}
                        </span>
                      )}
                      {menuMode === "admin" && (
                        <span className="sf-account-role-tag">ADMIN</span>
                      )}
                      <span className="sf-account-name">{displayName}</span>
                    </span>
                    <span className="sf-account-chevron" aria-hidden="true">
                      ▾
                    </span>
                  </button>

                  {accountMenuOpen &&
                    dropdownPos &&
                    typeof document !== "undefined" &&
                    createPortal(
                      <div
                        ref={accountMenuPortalRef}
                        data-testid="customer-account-dropdown"
                        className="sf-account-dropdown"
                        role="menu"
                        aria-label={dict.nav.accountMenu}
                        style={{
                          top: dropdownPos.top,
                          left: dropdownPos.left,
                          width: dropdownPos.width,
                          maxHeight: dropdownPos.maxHeight,
                        }}
                      >
                        <div className="sf-account-dropdown-head">
                          <strong>{displayName}</strong>
                          {user?.email && <small>{user.email}</small>}
                        </div>

                        {menuMode === "retail" && (
                          <>
                            <Link
                              href="/orders"
                              role="menuitem"
                              className="sf-dropdown-item"
                              onClick={() => setAccountMenuOpen(false)}
                            >
                              <span className="sf-dropdown-item-label">
                                <Package className="h-4 w-4 shrink-0" aria-hidden="true" />
                                <span>{dict.nav.myOrders}</span>
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-65" aria-hidden="true" />
                            </Link>
                            <Link
                              href="/account"
                              role="menuitem"
                              className="sf-dropdown-item"
                              onClick={() => setAccountMenuOpen(false)}
                            >
                              <span className="sf-dropdown-item-label">
                                <User className="h-4 w-4 shrink-0" aria-hidden="true" />
                                <span>{dict.nav.myProfile}</span>
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-65" aria-hidden="true" />
                            </Link>
                            <Link
                              href="/account#saved-addresses"
                              role="menuitem"
                              className="sf-dropdown-item"
                              onClick={() => setAccountMenuOpen(false)}
                            >
                              <span className="sf-dropdown-item-label">
                                <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
                                <span>{dict.nav.savedAddresses}</span>
                              </span>
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-65" aria-hidden="true" />
                            </Link>
                          </>
                        )}

                      {menuMode === "business_partner" && (
                        <>
                          <Link
                            href="/partner"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>{dict.nav.partnerDashboard}</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/partner#my-products"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>{dict.nav.manageProducts}</span>
                            <span>→</span>
                          </Link>
                        </>
                      )}

                      {menuMode === "admin" && (
                        <>
                          <Link
                            href="/admin"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>{dict.nav.adminDashboard}</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/admin/control-center"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>Control Center</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/admin/partners"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>Partners &amp; KYC</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/admin/orders"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>{dict.admin.ordersLink}</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/admin/products"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>{dict.admin.productsLink}</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/admin/categories"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>Categories</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/admin/coupons"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>Coupons</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/admin/reports"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>Reports</span>
                            <span>→</span>
                          </Link>
                          <Link
                            href="/admin/settings"
                            role="menuitem"
                            className="sf-dropdown-item"
                            onClick={() => setAccountMenuOpen(false)}
                          >
                            <span>Settings</span>
                            <span>→</span>
                          </Link>
                        </>
                      )}

                      {menuMode === "pending_partner" && (
                        <Link
                          href="/partner"
                          role="menuitem"
                          className="sf-dropdown-item"
                          onClick={() => setAccountMenuOpen(false)}
                        >
                          <span>{dict.nav.partnerDashboard}</span>
                          <span>→</span>
                        </Link>
                      )}

                      {menuMode === "unverified" && (
                        <button
                          type="button"
                          role="menuitem"
                          className="sf-dropdown-item"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            void refreshAuth();
                          }}
                        >
                          <span className="sf-dropdown-item-label">
                            <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>Refresh Account Role</span>
                          </span>
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-65" aria-hidden="true" />
                        </button>
                      )}

                      <div className="sf-dropdown-divider" />
                      <button
                        type="button"
                        role="menuitem"
                        className="sf-dropdown-item sf-dropdown-logout"
                        onClick={() =>
                          void handleLogout(
                            menuMode === "business_partner" ||
                              menuMode === "pending_partner"
                              ? "/partner-login"
                              : "/"
                          )
                        }
                      >
                        <span className="sf-dropdown-item-label">
                          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{dict.nav.logout}</span>
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-65" aria-hidden="true" />
                      </button>
                    </div>,
                    document.body
                  )}
                </div>
              )}
            </div>

            <Link href="/cart" className="sf-cart">
              <CartIcon />
              <span>
                {dict.nav.cart} ({cartCount})
              </span>
            </Link>
          </div>
        </section>
      </div>

      {/* STICKY NAVIGATION */}
      <nav className="sf-nav" aria-label="Main navigation">
          <div className="sf-nav-inner">
            <button
              type="button"
              className="sf-menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? `✕  ${dict.nav.closeMenu}` : `☰  ${dict.nav.menu}`}
            </button>

            <div className={`sf-lang-mobile ${menuOpen ? "is-open" : ""}`}>
              <div className="space-y-2">
                <ThemeToggle variant="mobile" />
                <LanguageSelector variant="mobile" />
              </div>
            </div>

            <div className={`sf-mobile-auth ${menuOpen ? "is-open" : ""}`}>
              {menuMode === "guest" ? (
                <>
                  <Link
                    href={loginHref}
                    className="sf-nav-link"
                    onClick={() => setMenuOpen(false)}
                  >
                    <span>🔐</span> {dict.nav.login}
                  </Link>
                  <Link
                    href="/register"
                    className="sf-nav-link"
                    onClick={() => setMenuOpen(false)}
                  >
                    <span>✨</span> {dict.nav.register}
                  </Link>
                </>
              ) : (
                <>
                  <div className="sf-mobile-auth-user">
                    {displayName}
                    {menuMode === "business_partner"
                      ? ` · ${dict.auth.businessPartner}`
                      : menuMode === "admin"
                        ? " · Admin"
                        : ""}
                  </div>

                  {menuMode === "retail" && (
                    <>
                      <Link
                        href="/orders"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <Package className="h-4 w-4 shrink-0" aria-hidden="true" /> {dict.nav.myOrders}
                      </Link>
                      <Link
                        href="/account"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <User className="h-4 w-4 shrink-0" aria-hidden="true" /> {dict.nav.myProfile}
                      </Link>
                      <Link
                        href="/account#saved-addresses"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" /> {dict.nav.savedAddresses}
                      </Link>
                    </>
                  )}

                  {menuMode === "business_partner" && (
                    <>
                      <Link
                        href="/partner"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <span>🏪</span> {dict.nav.partnerDashboard}
                      </Link>
                      <Link
                        href="/partner#my-products"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <span>🛍</span> {dict.nav.manageProducts}
                      </Link>
                    </>
                  )}

                  {menuMode === "admin" && (
                    <>
                      <Link
                        href="/admin"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <span>🛡️</span> {dict.nav.adminDashboard}
                      </Link>
                      <Link
                        href="/admin/control-center"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <span>⚙️</span> Control Center
                      </Link>
                      <Link
                        href="/admin/partners"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <span>🏪</span> Partners &amp; KYC
                      </Link>
                      <Link
                        href="/admin/orders"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <span>📦</span> {dict.admin.ordersLink}
                      </Link>
                      <Link
                        href="/admin/products"
                        className="sf-nav-link"
                        onClick={() => setMenuOpen(false)}
                      >
                        <span>🛍</span> {dict.admin.productsLink}
                      </Link>
                    </>
                  )}

                  {menuMode === "unverified" && (
                    <button
                      type="button"
                      className="sf-nav-link text-left"
                      style={{
                        background: "transparent",
                        border: 0,
                        cursor: "pointer",
                      }}
                      onClick={() => {
                        setMenuOpen(false);
                        void refreshAuth();
                      }}
                    >
                      <span>↻</span> Refresh Account Role
                    </button>
                  )}

                  <button
                    type="button"
                    className="sf-nav-link text-left"
                    style={{
                      background: "transparent",
                      border: 0,
                      cursor: "pointer",
                      color: "#fecdd3",
                    }}
                    onClick={() =>
                      void handleLogout(
                        menuMode === "business_partner" ||
                          menuMode === "pending_partner"
                          ? "/partner-login"
                          : "/"
                      )
                    }
                  >
                    <span>↪</span> {dict.nav.logout}
                  </button>
                </>
              )}
            </div>

            <div className={`sf-nav-links ${menuOpen ? "is-open" : ""}`}>
              <Link
                href="/"
                className={`sf-nav-link ${pathname === "/" ? "active" : ""}`}
                onClick={() => setMenuOpen(false)}
              >
                <span>⌂</span> {dict.nav.home}
              </Link>

              <Link
                href="/shop"
                className={`sf-nav-link ${pathname?.startsWith("/shop") ? "active" : ""}`}
                onClick={() => setMenuOpen(false)}
              >
                <span>🛍</span> {dict.nav.shopHalwa}
              </Link>

              <Link
                href="/#gift-collections"
                className="sf-nav-link"
                onClick={() => setMenuOpen(false)}
              >
                <span>🎁</span> Gift Boxes
              </Link>

              <Link
                href="/#build-your-box"
                className="sf-nav-link"
                onClick={() => setMenuOpen(false)}
              >
                <span>✦</span> Build Your Box
              </Link>

              {menuMode === "business_partner" ? (
                <Link
                  href="/partner"
                  className={`sf-nav-link ${pathname?.startsWith("/partner") ? "active" : ""}`}
                  onClick={() => setMenuOpen(false)}
                >
                  <span>🏪</span> {dict.nav.partnerDashboard}
                </Link>
              ) : menuMode === "admin" ? (
                <Link
                  href="/admin"
                  className={`sf-nav-link ${pathname?.startsWith("/admin") ? "active" : ""}`}
                  onClick={() => setMenuOpen(false)}
                >
                  <span>🛡️</span> {dict.nav.adminDashboard}
                </Link>
              ) : (
                <Link
                  href="/orders"
                  className={`sf-nav-link ${pathname?.startsWith("/orders") ? "active" : ""}`}
                  onClick={() => setMenuOpen(false)}
                >
                  <span>📦</span> {dict.nav.myOrders}
                </Link>
              )}

              <Link
                href="/#our-story"
                className="sf-nav-link"
                onClick={() => setMenuOpen(false)}
              >
                <span>▤</span> {dict.nav.ourStory}
              </Link>

              <Link
                href="/faq"
                className={`sf-nav-link ${pathname?.startsWith("/faq") ? "active" : ""}`}
                onClick={() => setMenuOpen(false)}
              >
                <span>?</span> {dict.nav.faq}
              </Link>

              <Link
                href="/contact"
                className={`sf-nav-link ${pathname?.startsWith("/contact") ? "active" : ""}`}
                onClick={() => setMenuOpen(false)}
              >
                <span>☎</span> {dict.nav.contact}
              </Link>
            </div>

            <div className={`sf-social-links ${menuOpen ? "is-open" : ""}`}>
              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="sf-contact sf-whatsapp"
              >
                <WhatsAppIcon /> {dict.common.whatsapp}
              </a>

              <a href={`tel:${PHONE_NUMBER}`} className="sf-contact sf-call">
                <PhoneIcon /> {dict.common.callUs}
              </a>

              <a
                href={INSTAGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="sf-contact sf-instagram"
                aria-label={dict.common.instagram}
              >
                <SocialIcon type="instagram" /> {dict.common.instagram}
              </a>

              <a
                href={FACEBOOK_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="sf-contact sf-facebook"
                aria-label={dict.common.facebook}
              >
                <SocialIcon type="facebook" /> {dict.common.facebook}
              </a>
            </div>
          </div>
        </nav>

      {/* TRUST STRIP */}
      <div className="sf-header sf-header-trust">
        <section className="sf-trust" aria-label={dict.common.brandFull}>
          <div className="sf-trust-inner">
            <div className="sf-trust-item">
              <span className="sf-trust-icon">🌿</span>
              <span className="sf-trust-copy">
                <strong>{dict.header.trust1Title}</strong>
                <small>{dict.header.trust1Subtitle}</small>
              </span>
            </div>

            <div className="sf-trust-item">
              <span className="sf-trust-icon">🥜</span>
              <span className="sf-trust-copy">
                <strong>{dict.header.trust2Title}</strong>
                <small>{dict.header.trust2Subtitle}</small>
              </span>
            </div>

            <div className="sf-trust-item">
              <span className="sf-trust-icon">🎁</span>
              <span className="sf-trust-copy">
                <strong>{dict.header.trust3Title}</strong>
                <small>{dict.header.trust3Subtitle}</small>
              </span>
            </div>

            <div className="sf-trust-item">
              <span className="sf-trust-icon">🚚</span>
              <span className="sf-trust-copy">
                <strong>{dict.header.trust4Title}</strong>
                <small>{dict.header.trust4Subtitle}</small>
              </span>
            </div>

            <div className="sf-trust-item">
              <span className="sf-trust-icon">🛡️</span>
              <span className="sf-trust-copy">
                <strong>{dict.header.trust5Title}</strong>
                <small>{dict.header.trust5Subtitle}</small>
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* FLOATING CONTACT BUTTONS */}
      <div className="sf-floating">
        <a
          href={WHATSAPP_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={dict.common.whatsapp}
          title={dict.common.whatsapp}
          className="sf-float-wa"
        >
          <WhatsAppIcon size={27} />
        </a>

        <a
          href={`tel:${PHONE_NUMBER}`}
          aria-label={dict.common.callUs}
          title={dict.common.callUs}
          className="sf-float-call"
        >
          <PhoneIcon size={19} />
        </a>

        <a
          href={INSTAGRAM_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={dict.common.instagram}
          title={dict.common.instagram}
          className="sf-float-instagram"
        >
          <SocialIcon type="instagram" />
        </a>

        <a
          href={FACEBOOK_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={dict.common.facebook}
          title={dict.common.facebook}
          className="sf-float-facebook"
        >
          <SocialIcon type="facebook" />
        </a>
      </div>
    </>
  );
}
