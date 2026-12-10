import type { NextConfig } from "next";
import { buildNextConfigHeaderRules } from "./lib/security-headers";

function extractHostname(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(
      trimmed.includes("://") ? trimmed : `https://${trimmed}`
    );
    const host = parsed.hostname.toLowerCase();
    if (!host || host.includes("*")) return null;
    return host;
  } catch {
    return null;
  }
}

function resolveAllowedDevOrigins(): string[] {
  const origins = new Set<string>([
    "localhost",
    "127.0.0.1",
    "aistudio.google.com",
    "*.aistudio.google.com",
  ]);

  const envUrls = [process.env.APP_URL, process.env.SHARED_APP_URL];
  for (const rawUrl of envUrls) {
    const host = extractHostname(rawUrl);
    if (!host) continue;
    origins.add(host);
    // Pair AI Studio dev/shared preview hosts without opening wildcard *.run.app.
    if (host.startsWith("ais-dev-") && host.endsWith(".run.app")) {
      origins.add(`ais-pre-${host.slice("ais-dev-".length)}`);
    } else if (host.startsWith("ais-pre-") && host.endsWith(".run.app")) {
      origins.add(`ais-dev-${host.slice("ais-pre-".length)}`);
    }
  }

  const extra = (process.env.ALLOWED_DEV_ORIGINS || "")
    .split(",")
    .map((entry) => extractHostname(entry))
    .filter((host): host is string => Boolean(host));
  for (const host of extra) {
    origins.add(host);
  }

  return Array.from(origins);
}

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  allowedDevOrigins: resolveAllowedDevOrigins(),
  async headers() {
    return buildNextConfigHeaderRules();
  },
};

export default nextConfig;
