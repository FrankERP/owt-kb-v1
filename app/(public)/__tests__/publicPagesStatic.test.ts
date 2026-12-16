// The public pages (`/privacidad`, `/soporte`) are left out of the auth middleware, so they must stay
// fixed text: no session, cookie, header, network, env or Sanity anywhere in their import closure, and
// prerendered (force-static). Same guard shape as the `(appauth)` pages (appAuthStatic.test.ts).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { walkImportClosure } from "@/app/mcp/oauth/__tests__/importClosure";
import PrivacyPage from "../privacidad/page";
import SupportPage from "../soporte/page";
import { PUBLIC_CONTACT_EMAIL } from "../publicContact";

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
        if (/\.(t|j)sx?$/.test(f)) expect(readFileSync(f, "utf8"), `${rel} reads env`).not.toMatch(/process\.env|cookies\(|headers\(\)|fetch\(/);
        // The walker follows static imports only, so a lazy load would slip past it.
        if (/\.(t|j)sx?$/.test(f)) expect(readFileSync(f, "utf8"), `${rel} loads lazily`).not.toMatch(/\bimport\(|\brequire\(/);
      }
    });
  }

  it("every page is force-static", () => {
    for (const p of PUBLIC_PAGES) {
      expect(readFileSync(path.join(REPO, p), "utf8"), p).toMatch(/export const dynamic = "force-static"/);
    }
  });

  it("the layout does not override the pages' static rendering", () => {
    expect(readFileSync(path.join(REPO, "app/(public)/layout.tsx"), "utf8")).not.toMatch(/export const (dynamic|revalidate|fetchCache)\b/);
  });

  it("both pages show the contact address", () => {
    expect(PUBLIC_CONTACT_EMAIL).toBe("contacto@example.org");
    for (const Page of [PrivacyPage, SupportPage]) {
      const html = renderToStaticMarkup(createElement(Page));
      expect(html).toContain(`mailto:${PUBLIC_CONTACT_EMAIL}`);
    }
  });

  it("the privacy page names how to ask for deletion", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain("Borrar tu cuenta y tus datos");
    expect(html).toContain("Desactivamos tu acceso");
    // Nothing promises an anonymisation the code does not do yet (docs/MOBILE.md, in-app account deletion).
    expect(html).not.toContain("Exmiembro");
    // Until it ships, the page says that a person who signed in or served keeps a disabled profile.
    expect(html).toContain("Hoy no tenemos cómo borrar todos tus datos");
    expect(html).not.toContain("te respondemos con lo que borramos");
  });
});
