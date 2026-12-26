// Theme gallery contract guard (Child A2).
//
// Covers what can be asserted WITHOUT a browser. The three occlusion assertions —
// "the intended subject is the topmost PAINTED body child" — need real layout and
// paint, so they live in the VR harness or, under A2's recommended default, in a
// recorded manual verification. jsdom cannot substitute: it performs no layout, so it
// could only produce the DOM-order check A2 explicitly rejects.
//
// What IS asserted here is the contract an implementer could otherwise quietly break:
// the theme class, the font variables, the `<body>` backdrop, the enumerated segments,
// and — most importantly — that the route stays INERT. It is PUBLIC as of
// ADR-0017; what protects it is that it reads nothing, not that it is gated.

import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { middlewareRuns } from "../routeMatcher";
import { stripComments, syntaxFor } from "../../../scripts/lib/strip-comments.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const GALLERY = "app/(gallery)/theme-gallery/[theme]";

/** Raw source, for asserting on prose and structure alike. */
function read(rel: string): string {
  return readFileSync(path.join(REPO_ROOT, rel), "utf8");
}

/**
 * Source with comments blanked — for any assertion of the form "this file does NOT
 * reference X". These files EXPLAIN why they avoid `Provider`, `useSession` and the
 * `(admin)` globals, so a raw-text check matches the explanation and fails. Reusing
 * A1's `stripComments` is the same fix A1 applied to the inventory for the same reason.
 */
function code(rel: string): string {
  return stripComments(read(rel), { syntax: syntaxFor(rel) });
}

describe("theme gallery — it is PUBLIC, and inertness is the whole auth story", () => {
  // SUPERSEDED BY ADR-0017. Child A2 chose to gate this route and left these
  // assertions to force a conversation before anyone opened it. That worked —
  // the conversation happened, over seven adversarial review rounds — so these
  // are REWRITTEN to record the new decision rather than deleted. A2's reasoning
  // was tier-and-cost (gating let it drop four containment mechanisms and ship at
  // Standard), not a property of the route.

  it("every gallery path is PUBLIC — no session required", () => {
    for (const p of [
      "/theme-gallery/dark/swatches",
      "/theme-gallery/light/planner",
      "/theme-gallery/sample/sample", // what routeMatcher's on-disk walk produces
    ]) {
      expect(middlewareRuns(p), `${p} must be public`).toBe(false);
    }
  });

  it("opens the SEGMENT, not the prefix", () => {
    // The `(?:/|$)` anchor is the difference between opening a route and opening
    // everything that starts with its name.
    expect(middlewareRuns("/theme-gallery-secrets")).toBe(true);
    expect(middlewareRuns("/theme-galleryX")).toBe(true);
    expect(middlewareRuns("/a/theme-gallery/x")).toBe(true);
  });

  it("is still NOT under /auth/ — the rejected alternative", () => {
    // Placing it under the already-excluded /auth/ prefix would have produced
    // IDENTICAL exposure while hiding it from the auth boundary. ADR-0017 takes
    // the visible route on purpose.
    expect(existsSync(path.join(REPO_ROOT, "app/(gallery)/auth"))).toBe(false);
  });

  it("carries a PUBLIC_ROUTES entry, and that entry is the DECISION", () => {
    // A2's version asserted the opposite — that no such entry existed, because
    // "that entry is the signal, not the fix". It is now the fix, and the signal
    // to watch for is an entry with no ADR behind it.
    const rm = read("app/utils/__tests__/routeMatcher.test.ts");
    expect(rm).toContain('"/theme-gallery/sample/sample"');
    expect(rm, "the entry must carry its rationale").toContain("ADR-0017");
  });
});

describe("theme gallery — the root layout contract", () => {
  const layout = read(`${GALLERY}/layout.tsx`);
  const layoutCode = code(`${GALLERY}/layout.tsx`);

  it("applies the theme to <html> from the route param", () => {
    expect(layout).toMatch(/className=\{`\$\{theme\}/);
  });

  it("applies all three font .variable classes — absent them every baseline is at fallback metrics", () => {
    for (const f of ["displayFont.variable", "bodyFont.variable", "labelFont.variable"]) {
      expect(layout).toContain(f);
    }
  });

  it("carries brand-atmosphere on <body> — 14 of the 15 classes composite over it", () => {
    // `.brand-atmosphere` IS the page wash. Without it the swatches paint over the bare
    // UA canvas, and step 4's "lightest rendered brand-atmosphere point in dark" — the
    // AA gate's own input — is not observable at all.
    expect(layout).toMatch(/<body className="[^"]*brand-atmosphere[^"]*"/);
    // Re-pointed at B-final. The gallery sits OUTSIDE the colour inventory — it is a
    // verification surface, not product colour — so its two retired utilities were never
    // B rows and no generated count would have caught them. Only a grep for remaining
    // USES did, which is why B-final runs one in addition to its three gates.
    expect(layout).toMatch(/<body className="[^"]*bg-surface-base[^"]*"/);
  });

  it("imports the (client) globals, not the (admin) ones", () => {
    // `(admin)/globals.css` is three bare @tailwind directives and carries none of the
    // @layer base font bindings.
    expect(layoutCode).toContain("(client)/globals.css");
    expect(layoutCode).not.toContain("(admin)/globals.css");
  });

  it("does NOT import Provider — it would fetch on mount and force dark", () => {
    // `(client)/layout.tsx` renders ActivityPing, which fetches. And next-themes 0.4.6
    // makes a nested ThemeProvider a pass-through, so the app's theme would be
    // un-overridable — defeating the route's entire purpose.
    expect(layoutCode).not.toMatch(/from ["'].*utils\/Provider["']/);
  });
});

describe("theme gallery — segment validation", () => {
  const page = read(`${GALLERY}/[fixture]/page.tsx`);

  it("sets dynamicParams = false — generateStaticParams ALONE does not 404", () => {
    // dynamicParams defaults to true, and an unlisted segment would then render on
    // demand, reflecting arbitrary input into a root class attribute.
    expect(page).toMatch(/export const dynamicParams = false/);
    expect(page).toContain("generateStaticParams");
  });

  it("enumerates exactly two themes and seven fixtures", () => {
    expect(read(`${GALLERY}/layout.tsx`)).toContain('["dark", "light"] as const');
    expect(page).toContain('["swatches", "dialog", "planner", "kids-planner", "controls", "song", "nav"] as const');
  });

  it("also calls notFound() for an unknown value reaching the component", () => {
    expect(page).toContain("notFound()");
  });

  // The bar's presentational half is the only one that can be hosted here:
  // BottomNav itself reads useSession and usePathname, which the hermetic sweep
  // below forbids — and which would break the prerender the route's public
  // safety argument rests on (ADR-0017).
  it("the nav fixture hosts the presentational bar, never BottomNav itself", () => {
    const src = read(`${GALLERY}/[fixture]/fixtures/NavFixture.tsx`);
    expect(src).toMatch(/from "@\/app\/components\/BottomNavBar"/);
    expect(src).not.toMatch(/BottomNav"/);
  });

  // A `CueDialog` throws without `CueDialogProvider`, and it throws at PRERENDER
  // time — which is how a permanently mounted (controlled) `SeatPicker` took the
  // `kids-planner` route down on Vercel with tsc, vitest and eslint all green
  // (2026-09-18). Every fixture that renders a CueDialog-bearing component mounts
  // the provider itself, the way `DialogFixture` and `NavFixture` do.
  it.each(["DialogFixture", "NavFixture", "KidsPlannerFixture"])(
    "%s mounts CueDialogProvider because it renders a CueDialog",
    (name) => {
      const src = read(`${GALLERY}/[fixture]/fixtures/${name}.tsx`);
      expect(src).toMatch(/CueDialogProvider/);
      expect(src).toMatch(/<CueDialogProvider>/);
    },
  );
});

describe("theme gallery — the fixtures are hermetic", () => {
  const names = [
    "SwatchesFixture",
    "DialogFixture",
    "PlannerFixture",
    "KidsPlannerFixture",
    "ControlsFixture",
    "SongPracticeFixture",
    "NavFixture",
  ] as const;
  const files = names.map((f) => read(`${GALLERY}/[fixture]/fixtures/${f}.tsx`));
  const codes = names.map((f) => code(`${GALLERY}/[fixture]/fixtures/${f}.tsx`));

  it("no fixture reads a session, fetches, or touches next-auth", () => {
    for (const src of codes) {
      expect(src).not.toMatch(/useSession|next-auth/);
      expect(src).not.toMatch(/\bfetch\(/);
    }
  });

  // WIDENED at ADR-0017. This guard is now the entire disclosure argument: the
  // route is public, so "it reads nothing" is what protects it, and the previous
  // version checked only the three FIXTURE files for only two patterns. It missed
  // layout.tsx, page.tsx, and any Sanity client entirely.
  //
  // STATED LIMIT, so nobody reads more into it than it checks: this is one level
  // deep. It would not catch a fixture importing a component that fetches. That
  // gap is bounded today — every API route stays gated, so a client-side fetch
  // from an anonymous visit gets a 307 — but a SERVER-side read would bake real
  // data into public prerendered HTML, where a 307 is irrelevant.
  it("NOTHING in the gallery reads data — the whole reason it can be public", () => {
    const files = [
      `${GALLERY}/layout.tsx`,
      `${GALLERY}/[fixture]/page.tsx`,
      ...names.map((f) => `${GALLERY}/[fixture]/fixtures/${f}.tsx`),
    ];
    for (const rel of files) {
      const src = code(rel);   // comments stripped: these files EXPLAIN what they avoid
      expect(src, `${rel} must not read a session`).not.toMatch(/useSession|next-auth|getServerSession|requireActive/);
      expect(src, `${rel} must not fetch`).not.toMatch(/\bfetch\(/);
      expect(src, `${rel} must not reach Sanity`).not.toMatch(/serverClient|operationalClient|writeClient|@\/sanity|groq/);
      expect(src, `${rel} must not read env`).not.toMatch(/process\.env/);
      // `next/headers` is a DIRECT request read — cookies(), headers(), draftMode()
      // — inside the level this guard covers, not the one-level-deep gap the ADR
      // discloses. It would also force dynamic rendering, silently un-prerendering
      // a route whose safety argument depends on being static.
      expect(src, `${rel} must not read the request`).not.toMatch(/next\/headers|\bcookies\(|\bheaders\(|\bdraftMode\(/);
      // "use server" would make an anonymously-reachable POST endpoint on a route
      // the middleware no longer touches. The fixtures pass `noop` mutation
      // handlers today — wiring one up is exactly the plausible next edit.
      expect(src, `${rel} must not declare a server action`).not.toMatch(/["']use server["']/);
    }
  });

  it("the planner fixture carries PLACEHOLDER names, not real people", () => {
    // This is load-bearing and was previously guarded only by a comment. Six real
    // team members' first names lived here until 2183b3d; the route is now
    // prerendered and served to the anonymous internet, so "make the planner more
    // realistic" — an edit this repo has already made once — would publish a real
    // person's name in world-readable HTML with nothing to stop it.
    const PLACEHOLDERS = new Set(["Anel", "Beto", "Cami", "Dani", "Emi", "Fito"]);
    const src = read(`${GALLERY}/[fixture]/fixtures/PlannerFixture.tsx`);
    const names = [...src.matchAll(/member_name:\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(names.length, "the fixture must still carry members").toBeGreaterThan(0);
    for (const n of names) {
      expect(
        PLACEHOLDERS.has(n),
        `"${n}" is not one of the agreed placeholders. This route is PUBLIC — a ` +
          `real member's name here is published to the anonymous internet. If the ` +
          `placeholder set is genuinely changing, change it here deliberately.`,
      ).toBe(true);
    }
  });

  it("the KIDS fixture carries PLACEHOLDER pair names, not the real roster", () => {
    // Same rule as the planner fixture above, and a bigger exposure: twelve pairs
    // is twenty-four real people. The route is PUBLIC and prerendered (ADR-0017),
    // so "make the kids board realistic" — the exact edit this repo already made
    // once, at 2183b3d — would publish the whole Oasis Kids roster to the
    // anonymous internet with nothing to stop it.
    const PLACEHOLDERS = new Set([
      "Bere", "Tania", "Iván", "Rocío", "Nadia", "Beto", "Pili", "Quique",
      "Rosa", "Julio", "Tere", "Uri", "Mafer", "Ulises", "Elisa", "Otto",
      "Vero", "Santi", "Wendy", "Nico", "Lupe", "Darío", "Zaira", "Lalo",
    ]);
    const src = read(`${GALLERY}/[fixture]/fixtures/KidsPlannerFixture.tsx`);
    // Every row of PAIR_NAMES: ["<pair>", "<room>", "<first>", "<second>"].
    const rows = [
      ...src.matchAll(/\["([^"]+)",\s*"(?:chiquitos|medianos|grandes)",\s*"([^"]+)",\s*"([^"]+)"\]/g),
    ];
    expect(rows.length, "the fixture must still carry pairs").toBe(12);
    for (const [, pairName, first, second] of rows) {
      for (const name of [first, second]) {
        expect(
          PLACEHOLDERS.has(name),
          `"${name}" is not one of the agreed placeholders. If the placeholder set ` +
            `is genuinely changing, change it here deliberately — a real member's ` +
            `name on this route is world-readable and not retractable.`,
        ).toBe(true);
      }
      expect(pairName).toBe(`${first} y ${second}`);
    }
  });

  it("the KIDS fixture hosts the LAYOUTS, never the planner shell", () => {
    // `KidsPlanner` owns the four mutation handlers. On a public, prerendered
    // route its "Publicar" button would be one click away from anybody who
    // happens to be signed in; the two layout components take every handler as a
    // prop, so the fixture can pass inert ones.
    const src = code(`${GALLERY}/[fixture]/fixtures/KidsPlannerFixture.tsx`);
    expect(src).toContain("KidsRotationBoard");
    expect(src).toContain("KidsSundayCards");
    expect(src).not.toMatch(/from ["']@\/app\/components\/kids\/KidsPlanner["']/);
  });

  it("the planner fixture ACTIVATES full screen — it is not a prop", () => {
    // `fullScreen` is useState(false) at PlannerGrid.tsx:553, entered only via the
    // toggle at :1823. A static render never reaches createPortal(surface,
    // document.body) — the one path worth baselining.
    const planner = files[2];
    expect(planner).toContain("data-planner-fullscreen");
    expect(planner).toContain(".click()");
  });

  it("PlannerGrid.tsx itself is unmodified — no fullScreen prop was added", () => {
    const src = code("app/components/admin/PlannerGrid.tsx");
    expect(src).toMatch(/const \[fullScreen, setFullScreen\] = useState\(false\)/);
    expect(src).not.toMatch(/fullScreen\??:\s*boolean;/); // not in PlannerGridProps
  });

  it("the dialog fixture mounts CueDialogProvider directly, not Provider", () => {
    expect(codes[1]).toContain("CueDialogProvider");
    expect(codes[1]).not.toMatch(/utils\/Provider/);
  });

  // The gallery is a BASELINE surface, so `data-motion="off"` is the default and every
  // capture is a final frame. `#motion` is the single documented escape hatch: one page,
  // opted in by URL, so `motion-on.spec.ts` can watch the dialog's enter actually run and
  // prove no ancestor is transformed while it does (the containing-block trap). If this
  // branch disappears, that spec silently captures two identical final frames and passes.
  it("GalleryMotion keeps animations only under the #motion hash", () => {
    const src = code(`${GALLERY}/GalleryMotion.tsx`);
    expect(src).toMatch(/location\.hash === "#motion"/);
    expect(src).toMatch(/removeAttribute\("data-motion"\)/);
    // The removal must beat the first paint, or the t=0 capture is already the end state.
    expect(src).toContain("useLayoutEffect");
  });
});
