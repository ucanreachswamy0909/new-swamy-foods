
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MADUGULA HALWA – SWAMY FOODS",
    short_name: "Swamy Foods",
    description:
      "Shop authentic Madugula Halwa and traditional sweets.",
    start_url: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#064e3b",
    orientation: "portrait-primary",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
  };
}
