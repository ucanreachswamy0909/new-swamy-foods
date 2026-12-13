import type { Metadata } from "next";
import { cookies } from "next/headers";
import localFont from "next/font/local";
import "./globals.css";
import StyledJsxRegistry from "@/app/registry";
import {
  THEME_PREPAINT_SCRIPT,
  ThemeProvider,
} from "@/components/theme/ThemeProvider";
import { CartProvider } from "@/hooks/useCart";
import { LanguageProvider } from "@/components/i18n/LanguageProvider";
import { AuthProvider } from "@/components/auth/AuthProvider";
import {
  LANGUAGE_COOKIE_NAME,
  getDictionary,
  getLocaleMeta,
  normalizeLocale,
} from "@/lib/i18n";

const playfairDisplay = localFont({
  src: "./fonts/playfair-display-latin.woff2",
  variable: "--font-display",
  weight: "400 900",
  style: "normal",
  display: "swap",
  fallback: ["Georgia", "Times New Roman", "serif"],
});

const plusJakartaSans = localFont({
  src: "./fonts/plus-jakarta-sans-latin.woff2",
  variable: "--font-sans-body",
  weight: "200 800",
  style: "normal",
  display: "swap",
  fallback: ["system-ui", "-apple-system", "Segoe UI", "sans-serif"],
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  variable: "--font-mono-code",
  weight: "100 800",
  style: "normal",
  display: "swap",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
});

export async function generateMetadata(): Promise<Metadata> {
  const cookieStore = await cookies();
  const initialLocale = normalizeLocale(
    cookieStore.get(LANGUAGE_COOKIE_NAME)?.value
  );
  const dict = getDictionary(initialLocale);

  const rawSiteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.swamyfoods.co.in").trim();
  let metadataBase: URL;
  try { metadataBase = new URL(rawSiteUrl.includes("://") ? rawSiteUrl : `https://${rawSiteUrl}`); }
  catch { metadataBase = new URL("https://www.swamyfoods.co.in"); }

  return {
    metadataBase,
    title: { default: dict.meta.siteTitle, template: "%s | SWAMY FOODS" },
    description: dict.meta.siteDescription,
    keywords: ["Madugula Halwa", "Madugula Foods", "Madugula Sweets", "Andhra traditional sweets", "SWAMY FOODS"],
    alternates: { canonical: "/" },
    openGraph: { type: "website", siteName: "MADUGULA HALWA – SWAMY FOODS", title: dict.meta.siteTitle, description: dict.meta.siteDescription, url: metadataBase.origin, locale: initialLocale === "te" ? "te_IN" : initialLocale === "hi" ? "hi_IN" : "en_IN" },
    twitter: { card: "summary_large_image", title: dict.meta.siteTitle, description: dict.meta.siteDescription },
    manifest: "/manifest.webmanifest",
    appleWebApp: {
      capable: true,
      statusBarStyle: "default",
      title: "Swamy Foods",
    },
    applicationName: "MADUGULA HALWA – SWAMY FOODS",
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const initialLocale = normalizeLocale(
    cookieStore.get(LANGUAGE_COOKIE_NAME)?.value
  );
  const meta = getLocaleMeta(initialLocale);

  return (
    <html
      lang={meta.bcp47}
      dir={meta.dir}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${playfairDisplay.variable} ${plusJakartaSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: THEME_PREPAINT_SCRIPT }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <StyledJsxRegistry>
          <ThemeProvider>
            <LanguageProvider initialLocale={initialLocale}>
              <AuthProvider>
                <CartProvider>{children}</CartProvider>
              </AuthProvider>
            </LanguageProvider>
          </ThemeProvider>
        </StyledJsxRegistry>
      </body>
    </html>
  );
}
