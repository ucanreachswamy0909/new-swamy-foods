"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme, type SwamyTheme } from "@/components/theme/ThemeProvider";

export type AdminThemeSwitcherVariant = "toolbar" | "drawer";

interface AdminThemeSwitcherProps {
  variant?: AdminThemeSwitcherVariant;
  className?: string;
}

const OPTIONS: ReadonlyArray<{
  value: SwamyTheme;
  label: string;
  ariaLabel: string;
}> = [
  { value: "light", label: "Light", ariaLabel: "Switch to Light Mode" },
  { value: "dark", label: "Dark", ariaLabel: "Switch to Dark Mode" },
];

/**
 * Global Light / Dark theme switcher for the SWAMY FOODS Admin workspace.
 * Syncs with ThemeProvider (`swamy-foods-theme` and `swamy-customer-account-theme`
 * localStorage keys) so theme state persists across all admin, account, and storefront pages.
 */
export default function AdminThemeSwitcher({
  variant = "toolbar",
  className = "",
}: AdminThemeSwitcherProps) {
  const { theme, mounted, setTheme } = useTheme();
  const activeTheme: SwamyTheme = mounted ? theme : "light";

  if (variant === "drawer") {
    return (
      <div
        role="group"
        aria-label="Theme mode"
        data-admin-theme-switcher="drawer"
        data-active-theme={activeTheme}
        className={`grid grid-cols-2 gap-1 rounded-lg border border-white/15 bg-white/[0.06] p-1 ${className}`}
      >
        {OPTIONS.map((opt) => {
          const active = activeTheme === opt.value;
          const Icon = opt.value === "light" ? Sun : Moon;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => setTheme(opt.value)}
              aria-label={opt.ariaLabel}
              aria-pressed={active}
              data-theme-option={opt.value}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-2 text-xs font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45] ${
                active
                  ? "bg-[#f4bd45] text-[#141006] shadow-sm"
                  : "text-emerald-100/80 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label="Theme mode"
      data-admin-theme-switcher="toolbar"
      data-active-theme={activeTheme}
      className={`inline-flex h-10 shrink-0 items-center gap-0.5 rounded-lg border border-stone-200 bg-stone-100/90 p-0.5 dark:border-emerald-800/80 dark:bg-[#071711] ${className}`}
    >
      {OPTIONS.map((opt) => {
        const active = activeTheme === opt.value;
        const Icon = opt.value === "light" ? Sun : Moon;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => setTheme(opt.value)}
            aria-label={opt.ariaLabel}
            aria-pressed={active}
            title={opt.ariaLabel}
            data-theme-option={opt.value}
            className={`inline-flex h-8.5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45] ${
              active
                ? "bg-white text-[#064531] shadow-sm dark:bg-[#133226] dark:text-[#f4bd45]"
                : "text-stone-600 hover:text-[#064531] dark:text-emerald-200/70 dark:hover:text-[#fff3dc]"
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
