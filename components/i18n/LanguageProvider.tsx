"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  DEFAULT_LOCALE,
  LANGUAGE_COOKIE_NAME,
  LANGUAGE_EXPLICIT_KEY,
  LANGUAGE_STORAGE_KEY,
  formatLocalizedCurrency,
  formatLocalizedDate,
  formatLocalizedDateTime,
  formatLocalizedNumber,
  getDictionary,
  getLocaleMeta,
  getLocalizedCategoryName,
  getLocalizedHalwaType,
  getLocalizedOrderStatusLabel,
  getLocalizedPackagingLabel,
  getLocalizedPaymentStatusLabel,
  getLocalizedProductContent,
  getLocalizedWeightLabel,
  interpolate,
  isSupportedLocale,
  normalizeLocale,
  type Locale,
  type LocaleDefinition,
  type LocalizedProductContent,
  type ProductTranslationSource,
  type TranslationDictionary,
} from "@/lib/i18n";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

interface LanguageContextValue {
  locale: Locale;
  meta: LocaleDefinition;
  dict: TranslationDictionary;
  t: (template: string, params?: Record<string, string | number>) => string;
  setLocale: (next: Locale) => void;
  formatCurrency: (
    amount: number,
    options?: { maximumFractionDigits?: number; minimumFractionDigits?: number }
  ) => string;
  formatNumber: (value: number) => string;
  formatDate: (
    input: string | Date | number | null | undefined,
    options?: Intl.DateTimeFormatOptions
  ) => string;
  formatDateTime: (input: string | Date | number | null | undefined) => string;
  translateProduct: (
    product: ProductTranslationSource | null | undefined
  ) => LocalizedProductContent;
  translateCategory: (
    categoryName: string,
    sfTranslations?: Record<string, unknown> | null
  ) => string;
  translateOrderStatus: (status: string | null | undefined) => string;
  translatePaymentStatus: (status: string | null | undefined) => string;
  translateHalwaType: (halwaType: string | null | undefined) => string;
  translatePackaging: (packaging: string | null | undefined) => string;
  translateWeight: (grams: number | null | undefined) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function writeLanguageCookie(locale: Locale) {
  if (typeof document === "undefined") return;
  document.cookie = `${LANGUAGE_COOKIE_NAME}=${encodeURIComponent(
    locale
  )}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function readCookieLocale(): Locale | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${LANGUAGE_COOKIE_NAME}=`));
  if (!match) return null;
  const raw = decodeURIComponent(match.slice(LANGUAGE_COOKIE_NAME.length + 1));
  return isSupportedLocale(raw) ? raw : null;
}

async function syncLocaleToServer(locale: Locale) {
  if (!isSupabaseConfigured) return;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch("/api/preferences/language", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ language: locale }),
    });
  } catch {
    // Non-blocking preference sync
  }
}

export function LanguageProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: Locale;
  children: ReactNode;
}) {
  const router = useRouter();
  const normalizedInitial = normalizeLocale(initialLocale);
  const [locale, setLocaleState] = useState<Locale>(normalizedInitial);
  const localeRef = useRef<Locale>(normalizedInitial);

  const setLocale = useCallback(
    (next: Locale) => {
      const target = normalizeLocale(next);
      localeRef.current = target;
      setLocaleState(target);

      try {
        localStorage.setItem(LANGUAGE_STORAGE_KEY, target);
        localStorage.setItem(LANGUAGE_EXPLICIT_KEY, "1");
      } catch {
        // Ignore storage errors in restricted environments
      }

      writeLanguageCookie(target);

      const meta = getLocaleMeta(target);
      if (typeof document !== "undefined") {
        document.documentElement.lang = meta.bcp47;
        document.documentElement.dir = meta.dir;
      }

      // Sync with signed-in profile if available, without blocking UI
      void syncLocaleToServer(target);

      // Refresh SSR components (e.g., /invoice/[id]) seamlessly without losing client cart/form state
      router.refresh();
    },
    [router]
  );

  // Sync document attributes and ref whenever locale changes
  useEffect(() => {
    localeRef.current = locale;
    const meta = getLocaleMeta(locale);
    document.documentElement.lang = meta.bcp47;
    document.documentElement.dir = meta.dir;
    writeLanguageCookie(locale);
  }, [locale]);

  // Initial client hydration check (URL ?lang= > localStorage > cookie) & cross-device auth sync
  useEffect(() => {
    let active = true;

    async function hydratePreferences() {
      // Check URL ?lang= only if customer hasn't explicitly chosen a language
      let urlLang: Locale | null = null;
      try {
        const params = new URLSearchParams(window.location.search);
        const paramLang = params.get("lang");
        if (paramLang && isSupportedLocale(paramLang)) {
          urlLang = paramLang;
        }
      } catch {
        // Ignore invalid URL search
      }

      let storedLang: Locale | null = null;
      let hasExplicitLocal = false;
      try {
        const rawStored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
        if (rawStored && isSupportedLocale(rawStored)) {
          storedLang = rawStored;
        }
        hasExplicitLocal = localStorage.getItem(LANGUAGE_EXPLICIT_KEY) === "1";
      } catch {
        // Ignore storage access errors
      }

      const cookieLang = readCookieLocale();

      if (hasExplicitLocal && storedLang) {
        if (storedLang !== localeRef.current && active) {
          setLocaleState(storedLang);
          writeLanguageCookie(storedLang);
        }
      } else if (urlLang) {
        if (urlLang !== localeRef.current && active) {
          setLocaleState(urlLang);
          writeLanguageCookie(urlLang);
          try {
            localStorage.setItem(LANGUAGE_STORAGE_KEY, urlLang);
          } catch {
            // Ignore
          }
        }
      } else if (storedLang) {
        if (storedLang !== localeRef.current && active) {
          setLocaleState(storedLang);
          writeLanguageCookie(storedLang);
        }
      } else if (cookieLang && cookieLang !== localeRef.current && active) {
        setLocaleState(cookieLang);
      }

      // Cross-device preference fetch for signed-in users (never overrides explicit local selection)
      if (!isSupabaseConfigured) return;
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) return;

        const res = await fetch("/api/preferences/language", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const json = await res.json();
        const remoteLang = json?.preferredLanguage;

        if (!active) return;
        if (
          !hasExplicitLocal &&
          !urlLang &&
          typeof remoteLang === "string" &&
          isSupportedLocale(remoteLang) &&
          remoteLang !== localeRef.current
        ) {
          setLocaleState(remoteLang);
          writeLanguageCookie(remoteLang);
          try {
            localStorage.setItem(LANGUAGE_STORAGE_KEY, remoteLang);
          } catch {
            // Ignore
          }
        } else if (hasExplicitLocal && storedLang && remoteLang !== storedLang) {
          void syncLocaleToServer(storedLang);
        }
      } catch {
        // Ignore network errors during initial preference sync
      }
    }

    void Promise.resolve().then(hydratePreferences);

    if (!isSupabaseConfigured) {
      return () => {
        active = false;
      };
    }

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== "SIGNED_IN" || !session?.access_token) return;
      let hasExplicit = false;
      try {
        hasExplicit = localStorage.getItem(LANGUAGE_EXPLICIT_KEY) === "1";
      } catch {
        // Ignore
      }
      if (hasExplicit) {
        void syncLocaleToServer(localeRef.current);
        return;
      }

      void fetch("/api/preferences/language", {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          const remoteLang = json?.preferredLanguage;
          if (
            active &&
            typeof remoteLang === "string" &&
            isSupportedLocale(remoteLang) &&
            remoteLang !== localeRef.current
          ) {
            setLocaleState(remoteLang);
            writeLanguageCookie(remoteLang);
            try {
              localStorage.setItem(LANGUAGE_STORAGE_KEY, remoteLang);
            } catch {
              // Ignore
            }
          }
        })
        .catch(() => undefined);
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<LanguageContextValue>(() => {
    const dict = getDictionary(locale);
    const meta = getLocaleMeta(locale);

    return {
      locale,
      meta,
      dict,
      t: (template, params) => (params ? interpolate(template, params) : template),
      setLocale,
      formatCurrency: (amount, options) => formatLocalizedCurrency(amount, locale, options),
      formatNumber: (val) => formatLocalizedNumber(val, locale),
      formatDate: (input, options) => formatLocalizedDate(input, locale, options),
      formatDateTime: (input) => formatLocalizedDateTime(input, locale),
      translateProduct: (product) => getLocalizedProductContent(product, locale),
      translateCategory: (categoryName, sfTranslations) =>
        getLocalizedCategoryName(categoryName, locale, sfTranslations),
      translateOrderStatus: (status) => getLocalizedOrderStatusLabel(status, dict),
      translatePaymentStatus: (status) => getLocalizedPaymentStatusLabel(status, dict),
      translateHalwaType: (halwaType) => getLocalizedHalwaType(halwaType, locale),
      translatePackaging: (packaging) => getLocalizedPackagingLabel(packaging, locale),
      translateWeight: (grams) => getLocalizedWeightLabel(grams, locale),
    };
  }, [locale, setLocale]);

  return (
    <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return ctx;
}
