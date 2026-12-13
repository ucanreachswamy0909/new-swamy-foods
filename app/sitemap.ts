import type { MetadataRoute } from "next";

const ORIGIN = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.swamyfoods.co.in").replace(/\\/$/, "");

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: ORIGIN, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${ORIGIN}/shop`, lastModified: now, changeFrequency: "daily", priority: 0.9 },
    { url: `${ORIGIN}/contact`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    { url: `${ORIGIN}/faq`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${ORIGIN}/privacy`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
  ];
}
