// Public pages — their own ROOT layout (App Store readiness, docs/MOBILE.md «Native apps — App Store»).
//
// `/privacidad` and `/soporte` are the two pages Apple asks every app to link from its App Store page
// (the privacy policy URL and the support URL). They must open for anyone, signed in or not, so the
// auth middleware leaves them out (`proxy.ts` and `MIDDLEWARE_MATCHER` in `app/utils/routeMatcher.ts`).
//
// Like `(appauth)` and `(gallery)`, this layout and its pages import NOTHING that reads a session,
// cookie, header, network, env or Sanity: they are fixed text, prerendered at build time. Guarded by
// `app/(public)/__tests__/publicPagesStatic.test.ts`. One exception, pinned by that test: `/android` (and
// `/android/latest.json`) read the latest Android release's public backstage.json from GitHub, through Next's
// data cache, and are made again at most every five minutes (ADR-0105, `android/androidRelease.ts`).
//
// Dark only (the brand's `:root`): following the device would need a script or the next-themes
// provider, and these pages carry no script on purpose.

import type { Metadata, Viewport } from "next";
import { bodyFont, displayFont, labelFont } from "../brandFonts";
import "../(client)/globals.css";
import "../brand.css";

export const metadata: Metadata = {
  title: "Backstage",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function PublicLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" className={`${displayFont.variable} ${bodyFont.variable} ${labelFont.variable}`}>
      <body className="brand-atmosphere font-body min-h-screen bg-surface-base text-ink">
        <main className="mx-auto max-w-2xl px-5 py-10 leading-relaxed">{children}</main>
      </body>
    </html>
  );
}
