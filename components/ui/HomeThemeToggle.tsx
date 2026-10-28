
"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "swamy-foods-home-theme";

export default function HomeThemeToggle() {
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(STORAGE_KEY);
    const shouldUseDark = savedTheme === "dark";

    document.documentElement.classList.toggle(
      "swamy-dark",
      shouldUseDark
    );

    setIsDark(shouldUseDark);
  }, []);

  function toggleTheme() {
    const nextIsDark = !isDark;

    document.documentElement.classList.toggle(
      "swamy-dark",
      nextIsDark
    );

    window.localStorage.setItem(
      STORAGE_KEY,
      nextIsDark ? "dark" : "light"
    );

    setIsDark(nextIsDark);
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={
        isDark ? "Switch to light mode" : "Switch to dark mode"
      }
      title={isDark ? "Light Mode" : "Dark Mode"}
      className="fixed right-4 top-24 z-[100] inline-flex min-h-11 items-center gap-2 rounded-full border border-[#d6a343] bg-[#fffaf0] px-4 py-2 text-sm font-bold text-[#2c160d] shadow-lg transition hover:-translate-y-0.5 hover:shadow-xl focus:outline-none focus:ring-2 focus:ring-[#d6a343] focus:ring-offset-2"
    >
      <span aria-hidden="true">
        {isDark ? "☀️" : "🌙"}
      </span>

      <span>
        {isDark ? "Light Mode" : "Dark Mode"}
      </span>
    </button>
  );
}
