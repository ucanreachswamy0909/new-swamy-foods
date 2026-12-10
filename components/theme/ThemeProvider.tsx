"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type SwamyTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "swamy-foods-theme";
const LEGACY_HOME_KEY = "swamy-foods-home-theme";
const LEGACY_ACCOUNT_KEY = "swamy-customer-account-theme";
const LEGACY_ADMIN_KEYS = [
  "swamy-admin-orders-theme",
  "swamy-admin-shipping-theme",
  "sf-product-admin-theme",
] as const;

type ThemeContextValue = {
  theme: SwamyTheme;
  isDark: boolean;
  mounted: boolean;
  setTheme: (next: SwamyTheme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function applyThemeToDocument(theme: SwamyTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const dark = theme === "dark";
  root.classList.toggle("dark", dark);
  root.classList.toggle("swamy-dark", dark);
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

export function readStoredTheme(): SwamyTheme | null {
  if (typeof window === "undefined") return null;
  try {
    const primary = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (primary === "light" || primary === "dark") return primary;

    const legacyHome = window.localStorage.getItem(LEGACY_HOME_KEY);
    if (legacyHome === "light" || legacyHome === "dark") return legacyHome;

    const legacyAccount = window.localStorage.getItem(LEGACY_ACCOUNT_KEY);
    if (legacyAccount === "light" || legacyAccount === "dark") {
      return legacyAccount;
    }

    for (const key of LEGACY_ADMIN_KEYS) {
      const legacyAdmin = window.localStorage.getItem(key);
      if (legacyAdmin === "light" || legacyAdmin === "dark") {
        return legacyAdmin;
      }
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return null;
}

export function resolveInitialTheme(): SwamyTheme {
  const stored = readStoredTheme();
  if (stored) return stored;

  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
        return "dark";
      }
    } catch {
      // Ignore matchMedia errors.
    }
  }

  return "light";
}

function persistTheme(theme: SwamyTheme) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    window.localStorage.setItem(LEGACY_HOME_KEY, theme);
    window.localStorage.setItem(LEGACY_ACCOUNT_KEY, theme);
    for (const key of LEGACY_ADMIN_KEYS) {
      window.localStorage.setItem(key, theme);
    }
  } catch {
    // Ignore storage write errors.
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<SwamyTheme>("light");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const resolved = resolveInitialTheme();
    applyThemeToDocument(resolved);
    queueMicrotask(() => {
      setThemeState(resolved);
      setMounted(true);
    });

    const handleStorage = (event: StorageEvent) => {
      if (
        event.key === THEME_STORAGE_KEY ||
        event.key === LEGACY_HOME_KEY ||
        event.key === LEGACY_ACCOUNT_KEY ||
        (event.key !== null &&
          (LEGACY_ADMIN_KEYS as readonly string[]).includes(event.key))
      ) {
        const next = readStoredTheme();
        if (next) {
          applyThemeToDocument(next);
          setThemeState(next);
        }
      }
    };

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;

    const handleSystemChange = (event: MediaQueryListEvent) => {
      if (readStoredTheme()) return;
      const next: SwamyTheme = event.matches ? "dark" : "light";
      applyThemeToDocument(next);
      setThemeState(next);
    };

    window.addEventListener("storage", handleStorage);
    mediaQuery?.addEventListener?.("change", handleSystemChange);

    return () => {
      window.removeEventListener("storage", handleStorage);
      mediaQuery?.removeEventListener?.("change", handleSystemChange);
    };
  }, []);

  const setTheme = useCallback((next: SwamyTheme) => {
    applyThemeToDocument(next);
    persistTheme(next);
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((current) => {
      const next: SwamyTheme = current === "dark" ? "light" : "dark";
      applyThemeToDocument(next);
      persistTheme(next);
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      isDark: theme === "dark",
      mounted,
      setTheme,
      toggleTheme,
    }),
    [theme, mounted, setTheme, toggleTheme]
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}

/**
 * Hydration-safe pre-paint inline script injected in RootLayout <head>.
 * Reads saved preference (or falls back to OS preference on first visit)
 * and sets `.dark`, `.swamy-dark`, `data-theme`, and `colorScheme`
 * before first paint to eliminate any Light/Dark flicker.
 */
export const THEME_PREPAINT_SCRIPT = `(function(){try{var k='swamy-foods-theme';var s=localStorage.getItem(k)||localStorage.getItem('swamy-foods-home-theme')||localStorage.getItem('swamy-customer-account-theme');var t=(s==='dark'||s==='light')?s:(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');var r=document.documentElement;var d=t==='dark';r.classList.toggle('dark',d);r.classList.toggle('swamy-dark',d);r.dataset.theme=t;r.style.colorScheme=t;}catch(e){}})();`;
