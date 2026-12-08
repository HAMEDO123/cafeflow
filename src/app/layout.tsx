import type { Metadata, Viewport } from "next";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/500.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "./globals.css";
import { Providers } from "./providers";
import { getLocaleInfo } from "@/i18n/server";
import { THEME_COLOR } from "@/lib/theme";
import { getTheme } from "@/lib/theme-server";
import { VersionWatch } from "@/components/version-watch";
import { buildId } from "@/server/build-id";

export const metadata: Metadata = {
  title: { default: "CafeFlow", template: "%s · CafeFlow" },
  description: "CafeFlow menu and POS",
  icons: { icon: "/cafeflow-icon-512.png", apple: "/cafeflow-icon-512.png" },
};

export async function generateViewport(): Promise<Viewport> {
  return {
    themeColor: THEME_COLOR[await getTheme()],
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [{ locale, dir }, theme, build] = await Promise.all([getLocaleInfo(), getTheme(), buildId()]);
  return (
    <html lang={locale} dir={dir} data-theme={theme} style={{ colorScheme: theme }} suppressHydrationWarning>
      <body className="min-h-dvh bg-bg font-sans text-ink antialiased">
        <Providers locale={locale} theme={theme}>
          {children}
          <VersionWatch current={build} />
        </Providers>
      </body>
    </html>
  );
}
