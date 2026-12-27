// The public pages (`/privacidad`, `/soporte`) are left out of the auth middleware, so they must stay
// fixed text: no session, cookie, header, network, env or Sanity anywhere in their import closure, and
// prerendered (force-static). Same guard shape as the `(appauth)` pages (appAuthStatic.test.ts).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { walkImportClosure } from "@/app/mcp/oauth/__tests__/importClosure";
import PrivacyPage from "../privacidad/page";
import SupportPage from "../soporte/page";
import { PUBLIC_CONTACT_EMAIL, RESPONSIBLE_ADDRESS, RESPONSIBLE_NAME } from "../publicContact";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");

const FORBIDDEN_EXTERNAL = [/^next-auth/, /^next\/headers$/, /^@sanity\//, /^next-sanity/, /^sanity$/, /^jose$/, /^node:/, /^next\/server$/];
// Every non-test file under app/(public): a new page, not-found, error or loading file is checked too.
function publicFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : publicFiles(full);
    return /\.(t|j)sx?$/.test(e.name) ? [path.relative(REPO, full)] : [];
  });
}
const PUBLIC_FILES = publicFiles(path.join(REPO, "app/(public)"));
const PUBLIC_PAGES = PUBLIC_FILES.filter((f) => f.endsWith("/page.tsx"));

// The /android page and /android/latest.json read the Android release's backstage.json from GitHub (ADR-0105).
const FETCHING_FILE = "/app/(public)/android/androidRelease.ts";

const FORBIDDEN_INTERNAL = [/\/sanity\/lib\//, /\/app\/utils\//, /\/auth\.ts$/, /\/app\/context\//, /\/app\/appAuth\//];

describe("the (public) pages load nothing", () => {
  it("finds the files it guards", () => {
    expect(PUBLIC_FILES).toEqual(expect.arrayContaining(["app/(public)/layout.tsx", "app/(public)/privacidad/page.tsx", "app/(public)/soporte/page.tsx"]));
  });

  for (const entry of PUBLIC_FILES) {
    it(entry, () => {
      const closure = walkImportClosure(path.join(REPO, entry), REPO);
      for (const ext of closure.externalSpecifiers) {
        for (const re of FORBIDDEN_EXTERNAL) expect(re.test(ext), `${entry} reaches ${ext}`).toBe(false);
      }
      for (const f of closure.files) {
        const rel = "/" + path.relative(REPO, f);
        for (const re of FORBIDDEN_INTERNAL) expect(re.test(rel), `${entry} reaches ${rel}`).toBe(false);
        if (/\.(t|j)sx?$/.test(f)) expect(readFileSync(f, "utf8"), `${rel} reads env`).not.toMatch(/process\.env|cookies\(|headers\(\)/);
        // One file may fetch, and only GitHub's fixed latest-release asset (ADR-0105; pinned below).
        if (/\.(t|j)sx?$/.test(f) && rel !== FETCHING_FILE) expect(readFileSync(f, "utf8"), `${rel} fetches`).not.toMatch(/fetch\(/);
        // The walker follows static imports only, so a lazy load would slip past it.
        if (/\.(t|j)sx?$/.test(f)) expect(readFileSync(f, "utf8"), `${rel} loads lazily`).not.toMatch(/\bimport\(|\brequire\(/);
      }
    });
  }

  it("the one fetch reads GitHub's latest Android release and nothing else (ADR-0105)", () => {
    const src = readFileSync(path.join(REPO, FETCHING_FILE), "utf8");
    expect(src.match(/fetch\(/g)).toHaveLength(1);
    expect(src).toMatch(/await fetch\(ANDROID_RELEASE_JSON_URL, \{\s*next: \{ revalidate: RELEASE_REVALIDATE_SECONDS \}/);
    expect(src).toContain('const LATEST = `https://github.com/${ANDROID_RELEASES_REPO}/releases/latest/download`;');
    expect(src).not.toMatch(/headers:|credentials:|Authorization/);
  });

  it("every page is force-static", () => {
    for (const p of PUBLIC_PAGES) {
      expect(readFileSync(path.join(REPO, p), "utf8"), p).toMatch(/export const dynamic = "force-static"/);
    }
  });

  it("the layout does not override the pages' static rendering", () => {
    expect(readFileSync(path.join(REPO, "app/(public)/layout.tsx"), "utf8")).not.toMatch(/export const (dynamic|revalidate|fetchCache)\b/);
  });

  it("both pages show the contact address", () => {
    expect(PUBLIC_CONTACT_EMAIL).toBe("contacto@oasis.mx");
    for (const Page of [PrivacyPage, SupportPage]) {
      const html = renderToStaticMarkup(createElement(Page));
      expect(html).toContain(`mailto:${PUBLIC_CONTACT_EMAIL}`);
    }
  });

  it("the privacy page names the responsible party and its address", () => {
    // LFPDPPP asks for the responsible party's identity and address (Frank, 2026-12-17).
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(RESPONSIBLE_NAME).toBe("Oasis Refugio de Gracia A.R.");
    expect(html).toContain(RESPONSIBLE_NAME);
    expect(html).toContain(RESPONSIBLE_ADDRESS);
  });

  it("the privacy page describes the in-app deletion that shipped (ADR-0096)", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain("Borrar tu cuenta y tus datos");
    expect(html).toContain("Perfil → Seguridad → Eliminar mi cuenta");
    // The page promises a deletion in the app, so the door it relies on must exist.
    expect(existsSync(path.join(REPO, "app/api/app/v1/me/delete-account/route.ts"))).toBe(true);
    // ...and the words it names are the iOS app's own: a rename there fails here.
    expect(readFileSync(path.join(REPO, "native/ios/Backstage/API/AccountDeletion.swift"), "utf8")).toContain(
      'static let row = "Eliminar mi cuenta"',
    );
    expect(readFileSync(path.join(REPO, "native/ios/Backstage/Views/ProfileViews.swift"), "utf8")).toContain(
      'ProfileSection(title: "Seguridad")',
    );
    // What stays is said, not hidden: the seat placeholder and the notice texts' 400 days.
    expect(html).toContain("«Exmiembro»");
    expect(html).toContain("400 días");
    // Someone without an Apple device still has a way.
    expect(html).toContain("Desactivamos tu acceso");
    // The pre-ADR-0096 wording is gone.
    expect(html).not.toContain("Hoy no tenemos cómo borrar todos tus datos");
    expect(html).not.toContain("Estamos preparando");
  });

  it("the privacy page discloses what stays readable without signing in (ADR-0095)", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain("se puede leer sin entrar a Backstage");
    expect(html).toContain("catálogo de canciones");
    expect(html).toContain("notas para el equipo");
  });

  it("the support page points to the in-app deletion", () => {
    const html = renderToStaticMarkup(createElement(SupportPage));
    expect(html).toContain("Perfil → Seguridad → Eliminar mi cuenta");
    expect(html).toContain('href="/privacidad"');
  });

  it("the Apple app opens these two pages from Perfil (Guideline 5.1.1(i))", () => {
    // Renaming a page here would leave the app's «Privacidad y ayuda» rows on a 404.
    const config = readFileSync(path.join(REPO, "native/ios/Backstage/App/AppConfig.swift"), "utf8");
    expect(config).toContain('static let privacyPath = "/privacidad"');
    expect(config).toContain('static let supportPath = "/soporte"');
    expect(existsSync(path.join(REPO, "app/(public)/privacidad/page.tsx"))).toBe(true);
    expect(existsSync(path.join(REPO, "app/(public)/soporte/page.tsx"))).toBe(true);
    expect(readFileSync(path.join(REPO, "native/ios/Backstage/Views/ProfileViews.swift"), "utf8")).toContain(
      "ProfileSection(title: LegalCopy.section) { LegalBlock() }",
    );
  });
});
