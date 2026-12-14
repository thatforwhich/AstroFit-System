import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Cinzel, Grenze_Gotisch } from "next/font/google";
import SwRegister from "./components/SwRegister";

// SPEC.md §13 type tiers: Cinzel for page titles and section headings, Grenze Gotisch for drama only.
// Everything else uses the phone's own font (--font-ui in globals.css).
const serif = Cinzel({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-serif", display: "swap" });
const gothic = Grenze_Gotisch({ subsets: ["latin"], weight: ["500", "600", "700"], variable: "--font-gothic", display: "swap" });

export const metadata: Metadata = {
  title: "AstroFit",
  description: "Self-hosted lifting and cardio tracker.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, statusBarStyle: "black", title: "AstroFit" },
  other: { "mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
  themeColor: "#0d0b10",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${serif.variable} ${gothic.variable}`}>
        <SwRegister />
        {children}
      </body>
    </html>
  );
}
