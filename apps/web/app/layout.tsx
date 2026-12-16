import type { Metadata, Viewport } from "next";
import "./globals.css";
import { THEME_BOOT } from "@/lib/theme";
import { LANG_BOOT } from "@/lib/lang";
import { ServiceWorkerRegister } from "./sw-register";

// `/` is the public front page now, so this title is what shows in search
// results and shared links — it has to name the product rather than the
// operator's inbox screen.
export const metadata: Metadata = {
  metadataBase: new URL("https://nexusagenticos.com"),
  title: {
    default: "Nexus Agentic OS — one console for every WhatsApp conversation",
    template: "%s · Nexus Agentic OS",
  },
  description:
    "Five UAE businesses share one WhatsApp number. Nexus classifies each enquiry, routes it to the right business, and holds every AI reply to that business's governance policy before it sends.",
  openGraph: {
    type: "website",
    url: "https://nexusagenticos.com",
    siteName: "Nexus Agentic OS",
    title: "Nexus Agentic OS — one console for every WhatsApp conversation",
    description:
      "One WhatsApp number, five businesses. Every reply is routed, checked and logged before it reaches a customer.",
  },
  // Installed from Safari's Add to Home Screen, iOS opens Nexus full screen
  // under its own name and icon (spec 2026-10-09-nexus-mobile-app-design.md).
  appleWebApp: { capable: true, title: "Nexus", statusBarStyle: "default" },
  // The glass hexagon in every tab (1 Nov 2026): SVG where the browser takes
  // it, sharp at any size; a 32px PNG where it does not; the iPhone's own.
  icons: {
    icon: [
      { url: "/icons/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
};

// The status bar and Android task switcher take the dock's near-black (Cream, 1 Nov 2026).
// viewportFit "cover" lets the phone inbox use the full screen; the layouts pad
// with env(safe-area-inset-*) themselves.
export const viewport: Viewport = {
  themeColor: "#052844",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: THEME_BOOT sets data-theme on <html> before React
    // hydrates, so the server's attribute-less tag is expected to differ.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Before first paint — a dark console must never flash white. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        {/* Arabic screens (16 Dec 2026): lang and dir before paint, so Arabic never flashes left to right. */}
        <script dangerouslySetInnerHTML={{ __html: LANG_BOOT }} />
      </head>
      <body className="h-screen bg-sky-50 text-slate-900">
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}
