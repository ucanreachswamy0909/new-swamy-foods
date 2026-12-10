"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/theme/ThemeProvider";

type ThemeToggleVariant = "header" | "mobile" | "bar" | "compact";

export default function ThemeToggle({
  variant = "header",
  className = "",
}: {
  variant?: ThemeToggleVariant;
  className?: string;
}) {
  const { isDark, mounted, toggleTheme } = useTheme();

  const label = isDark ? "Switch to Light Mode" : "Switch to Dark Mode";
  const shortText = isDark ? "Light" : "Dark";
  const fullText = isDark ? "Light Mode" : "Dark Mode";

  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={label}
        aria-pressed={isDark}
        title={label}
        data-theme-toggle="true"
        className={`flex min-h-11 w-full items-center justify-between rounded-xl border border-[#f4bd45]/45 bg-[#04281c] px-3.5 py-2.5 text-xs font-extrabold text-[#fff4d6] transition hover:bg-[#083e2d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45] ${className}`}
      >
        <span className="inline-flex items-center gap-2">
          {mounted && isDark ? (
            <Sun className="h-4 w-4 text-[#f4bd45]" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 text-[#f4bd45]" aria-hidden="true" />
          )}
          <span>{fullText}</span>
        </span>
        <span className="text-[11px] font-bold text-[#ffd978]">
          {mounted && isDark ? "ON" : "OFF"}
        </span>
      </button>
    );
  }

  if (variant === "bar" || variant === "compact") {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={label}
        aria-pressed={isDark}
        title={label}
        data-theme-toggle="true"
        className={`inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-[#d6a343] bg-[#fffaf0] px-3.5 py-1.5 text-xs font-extrabold text-[#064531] shadow-sm transition hover:-translate-y-0.5 hover:bg-[#fff2d1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45] dark:border-[#f4bd45]/60 dark:bg-[#112e22] dark:text-[#fff3dc] dark:hover:bg-[#183f2f] ${className}`}
      >
        {mounted && isDark ? (
          <Sun className="h-4 w-4 shrink-0 text-[#f4bd45]" aria-hidden="true" />
        ) : (
          <Moon className="h-4 w-4 shrink-0 text-[#064531] dark:text-[#f4bd45]" aria-hidden="true" />
        )}
        <span>{variant === "compact" ? shortText : fullText}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      aria-pressed={isDark}
      title={label}
      data-theme-toggle="true"
      className={`sf-theme-toggle inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#c9a34a] bg-gradient-to-br from-[#ffffff] to-[#fff3d0] px-3 py-1.5 text-xs font-extrabold text-[#064531] shadow-sm transition hover:-translate-y-0.5 hover:border-[#07513a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f4bd45] dark:border-[#f4bd45]/65 dark:from-[#123325] dark:to-[#0a2118] dark:text-[#fff3dc] dark:hover:border-[#f4bd45] ${className}`}
    >
      {mounted && isDark ? (
        <Sun className="h-4 w-4 shrink-0 text-[#f4bd45]" aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4 shrink-0 text-[#064531] dark:text-[#f4bd45]" aria-hidden="true" />
      )}
      <span>{shortText}</span>
    </button>
  );
}
