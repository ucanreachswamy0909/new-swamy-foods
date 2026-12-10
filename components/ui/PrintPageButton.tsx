"use client";

import { Printer } from "lucide-react";

export default function PrintPageButton({
  label = "Print / Save Invoice PDF",
}: {
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-6 py-3 font-semibold text-white shadow hover:bg-green-800"
    >
      <Printer className="h-4 w-4" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
