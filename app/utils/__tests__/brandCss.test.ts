// Structural guard for the token file (Child A1 step 4).
//
// `app/brand.css` is outside LINT — `eslint.config.mjs` loads no CSS processor,
// so `npx eslint app/brand.css` reports 0 errors and `tsc` never reads it. It is
// NOT ungated: `app/components/admin/__tests__/participationAlongside.test.tsx`
// reads it and pins `.brand-admin-frame` and `[data-route-main]:has(.planner-wide)`
// (`.brand-admin-shell` was pinned there too until R5 deleted it — ADR-0035). What has NO enforcement is its
// TOKEN/THEME STRUCTURE, and that is what this file adds.
//
// The failure being closed is silent. An undeclared `var()` is invalid at
// computed-value time, so the whole declaration is DROPPED — `.brand-atmosphere`'s
// body wash and every inset highlight simply vanish, with tsc, eslint and vitest
// all green.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripComments, syntaxFor } from "../../../scripts/lib/strip-comments.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** Emitted at runtime by `next/font` via its `.variable` classes, and declared in
 *  neither `brand.css` nor `tailwind.config.ts`. Named explicitly rather than
 *  scoped away by a `--brand-` prefix: a prefix scope would make the synthetic
 *  fire-proof below vacuous, because a scratch `var(--nonexistent)` would fall
 *  outside the guard's attention entirely. */
const EXTERNALLY_DECLARED = new Set(["--font-display", "--font-body", "--font-label"]);

/** Non-colour custom properties. Theme parity is colour-scoped, so these are
 *  outside the assertion — an unscoped parity check would demand a nonsensical
 *  `.light --brand-radius-panel`. */
const NON_COLOUR = new Set([
  "--brand-radius-panel",
  "--brand-radius-control",
  "--brand-duration-fast",
  "--brand-duration-reveal",
]);

/** The reference set spans the inventory's glob MINUS `__tests__` — without that
 *  exclusion this guard's own synthetic fixtures poison the set it asserts against —
 *  plus `tailwind.config.ts`, which references the same variables one file over. */
function referenceFiles(): string[] {
  const out: string[] = [];
  const exts = new Set([".tsx", ".ts", ".mjs", ".css"]);
  const walk = (dir: string) => {
    for (const e of readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (rel.includes("__tests__")) continue;
      if (e.isDirectory()) walk(rel);
      else if (exts.has(path.extname(rel))) out.push(rel);
    }
  };
  walk("app");
  out.push("tailwind.config.ts");
  return out.sort();
}

function read(rel: string): string {
  const raw = readFileSync(path.join(REPO_ROOT, rel), "utf8");
  return stripComments(raw, { syntax: syntaxFor(rel) });
}

/** Declarations come from `brand.css` ONLY.
 *
 *  `tailwind.config.ts` declares ZERO custom properties — it only references them.
 *  Treating it as a declaration source makes every `--brand-*` self-declaring, so
 *  after a rename the reference at `AdminPanel.tsx` stays green and the admin-tab
 *  ring vanishes: the guard would be permanently green against the exact failure
 *  it exists to catch. */
function declaredProperties(css: string): Set<string> {
  return new Set([...css.matchAll(/(--[a-z][a-z0-9-]*)\s*:/gi)].map((m) => m[1]));
}

function referencedProperties(src: string): string[] {
  return [...src.matchAll(/var\(\s*(--[a-z][a-z0-9-]*)/gi)].map((m) => m[1]);
}

/** Colour-scoped: classify DECLARED variables by value shape, and treat an
 *  UNDECLARED reference as a colour unless it is on the externally-declared list. */
function isColourProperty(name: string, css: string): boolean {
  if (EXTERNALLY_DECLARED.has(name)) return false;
  if (NON_COLOUR.has(name)) return false;
  const m = css.match(new RegExp(`${name}\\s*:\\s*([^;]+);`, "i"));
  if (!m) return true; // undeclared → treat as a colour, so the guard can fire
  return /^\s*\d{1,3}\s+\d{1,3}\s+\d{1,3}\s*$/.test(m[1]) || /#[0-9a-f]{3,8}|rgba?\(|hsla?\(/i.test(m[1]);
}

// ---------------------------------------------------------------------------
// (a) Reference integrity — ACTIVE NOW
// ---------------------------------------------------------------------------

describe("brand.css — (a) every colour var() referenced is declared", () => {
  const css = read("app/brand.css");
  const declared = declaredProperties(css);

  it("is green against the real tree today", () => {
    const dangling: string[] = [];
    for (const rel of referenceFiles()) {
      for (const name of referencedProperties(read(rel))) {
        if (declared.has(name) || EXTERNALLY_DECLARED.has(name)) continue;
        if (!isColourProperty(name, css)) continue;
        dangling.push(`${rel} → ${name}`);
      }
    }
    expect(dangling).toEqual([]);
  });

  it("sees references OUTSIDE the token files — a file-scoped set cannot", () => {
    // The POINT is the SCOPE, not the variable names: colour custom properties are
    // referenced from component files, so a guard that reads only brand.css and
    // tailwind.config.ts would stay green while a rename silently dropped them.
    //
    // These two sites used to name `--brand-beam` and `--brand-signal` and were the
    // proof that a file-scoped set is insufficient. Child B renamed them — which is
    // exactly the event this assertion existed to survive — so it now names what they
    // became. It goes red if either site stops referencing a property, or if the scan
    // narrows back to the token files.
    //
    // The admin site moved on 2026-09-09 (M0b-2 Task 5): the active tab's pill
    // shadow used to live inline on AdminPanel's button and now lives in the
    // shared `SlidingIndicator` primitive it renders, so the `--accent-rgb`
    // reference moved with it.
    //
    // The second site was `/admin`'s «Acceso autorizado» pill, whose dot glowed
    // in `--positive-fg-rgb`. R5 deleted the pill with the rest of the page's
    // chrome (ADR-0035), so the same property is read from `DayCard`'s
    // "this is you" ring — a member-facing surface, and no more likely to be
    // the last of its kind than the pill was.
    //
    // That ring went with the card's chip grid in the Inicio redesign
    // (2026-10-21: faces in folding sections, coloured by token classes only),
    // so the property is read from the agenda's "you serve this day" dot glow.
    const admin = read("app/components/ui/SlidingIndicator.tsx");
    // «Bloque con luz» (2.0) took the agenda's rail and its glow; the property read here is now
    // the day's light on a «Roles del mes» card.
    const roles = read("app/components/admin/ServicesRolesSheet.tsx");
    expect(referencedProperties(admin)).toContain("--accent-rgb");
    expect(referencedProperties(roles)).toContain("--day-sun-glow");
  });

  it("FIRES on an undeclared colour reference (synthetic — the fire-proof)", () => {
    const synthetic = ".x { box-shadow: 0 0 0 1px rgb(var(--brand-nonexistent) / 0.15); }";
    const dangling = referencedProperties(synthetic).filter(
      (n) => !declared.has(n) && !EXTERNALLY_DECLARED.has(n) && isColourProperty(n, css),
    );
    expect(dangling).toEqual(["--brand-nonexistent"]);
  });

  it("does NOT fire on the three next/font variables, which are declared elsewhere", () => {
    const config = read("tailwind.config.ts");
    const fontRefs = referencedProperties(config).filter((n) => n.startsWith("--font-"));
    expect(fontRefs.length).toBeGreaterThan(0);
    expect(fontRefs.every((n) => EXTERNALLY_DECLARED.has(n))).toBe(true);
  });

  it("tailwind.config.ts declares nothing — it belongs to the reference set only", () => {
    expect(declaredProperties(read("tailwind.config.ts")).size).toBe(0);
  });

  // A `var()`-integrity guard cannot see Tailwind UTILITY references:
  // `selection:bg-brand-beam/35` consumes the `brand.beam` KEY, not a `var()`.
  // Deleting that key silently drops the utility on both root layouts. That guard
  // belongs to Child B, which is the change that removes the key.
  it("records that utility references are out of scope, and where they are covered", () => {
    const client = read("app/(client)/layout.tsx");
    // Re-pointed by Child B: the utility is now `selection:bg-accent`. The POINT of
    // this assertion is unchanged and is not about the spelling — a utility class
    // references its custom property through Tailwind's config, never directly, so
    // it can never appear in this file's `var()` references. That is why the
    // reference-integrity scan above cannot see utility usage, and why the category-10
    // count in the inventory is what covers it instead.
    expect(client).toContain("selection:bg-accent");
    expect(referencedProperties(client)).not.toContain("--accent-rgb");
  });
});

// ---------------------------------------------------------------------------
// (b) Theme parity — AUTHORED, DORMANT until Child D
// ---------------------------------------------------------------------------

/** Self-activates on ".light declares >= 1 custom property".
 *
 *  Step 5 adds only `color-scheme`, which is not a custom property, so this stays
 *  dormant here and binds in Child D. Landing it active today would go red against
 *  every colour `:root` property — this plan failing its own done-gate.
 *
 *  THE TRIGGER MATCHES THE SELECTOR FORM, SO THE FORM IS BINDING ON CHILD D: if D
 *  hardens `.light` to `:root.light` for specificity, it must update this matcher in
 *  the same change or the guard silently un-arms forever. */
function lightBlock(css: string): string | null {
  const m = css.match(/(^|\})\s*\.light\s*\{([^}]*)\}/);
  return m ? m[2] : null;
}

function customProperties(block: string): Set<string> {
  return new Set([...block.matchAll(/(--[a-z][a-z0-9-]*)\s*:/gi)].map((m) => m[1]));
}

function rootBlock(css: string): string {
  const m = css.match(/:root\s*\{([^}]*)\}/);
  return m ? m[1] : "";
}

function parityViolations(css: string): string[] {
  const light = lightBlock(css);
  if (light === null) return [];
  const lightProps = customProperties(light);
  if (lightProps.size === 0) return []; // dormant
  const rootProps = [...customProperties(rootBlock(css))].filter((n) => isColourProperty(n, css));
  const out: string[] = [];
  for (const n of rootProps) if (!lightProps.has(n)) out.push(`:root declares ${n} with no .light counterpart`);
  for (const n of lightProps) if (!rootProps.includes(n)) out.push(`.light declares ${n} with no :root counterpart`);
  return out.sort();
}

describe("brand.css — (b) theme parity, dormant until .light carries custom properties", () => {
  const css = read("app/brand.css");

  it("is ACTIVE as of Child D: .light carries a counterpart for every colour role", () => {
    // This assertion was authored dormant, and it self-activated the moment Child D
    // declared its first custom property in `.light` — which is the whole reason it was
    // written that way. It used to assert `.size === 0`; the flip is the milestone, not
    // a weakening.
    //
    // What it enforces now is the thing that makes Child D ATOMIC: a `:root` colour with
    // no `.light` counterpart falls back to the dark value in light mode, silently and
    // per-property. There is no half-themed state this guard will let through.
    expect(lightBlock(css)).not.toBeNull();
    expect(customProperties(lightBlock(css) ?? "").size).toBeGreaterThan(0);
    expect(parityViolations(css)).toEqual([]);
  });

  it("counts both sides, so a role added to one block alone cannot pass", () => {
    // 99 colour properties per side — 67 base roles and 32 composed tokens. The four
    // non-colour ones (`--brand-radius-*`, `--brand-duration-*`) are correctly excluded:
    // a light radius is nonsense, and demanding one would make the guard unsatisfiable.
    //
    // The first expectation is the real invariant and cannot go stale. The pinned total
    // is deliberately maintained by hand so that ADDING a role is a visible decision —
    // it went 87 -> 89 for the tints, 90 when `--on-fill` fixed the dark-in-both fills,
    // and 92 when `--placeholder` and `--edge-control` answered a MEASURED WCAG
    // failure (placeholders 3.55 dark / 3.09 light against 4.5; input borders 1.46 /
    // 1.42 against 3.0), 93 when `--warning-glow` replaced the Sabado card's
    // `shadow-warning-fg/20` — a yellow bloom that read as an alert in light mode,
    // 95 when `--skeleton-base` and `--skeleton-sweep` (Task 6 fix round 1,
    // 2026-09-08) replaced the two raw alpha literals `.brand-skeleton`'s rule
    // body had used, 96 when `--sheen-highlight` (Task 7, 2026-09-08, same
    // ruling) replaced the one raw alpha literal `.brand-btn-sheen::after`'s rule
    // body would otherwise have used, and 97 when `--lit-beam` (Task 8, 2026-09-10,
    // same ruling) replaced the one raw alpha literal `.brand-lit-card[data-lit]
    // ::after`'s conic-gradient stop would otherwise have used — this is
    // registration, not a bumped pin: the tokenLayer.test.ts rule-body-literal
    // pin stays at 69. 99 when `--surface-card` and `--atmosphere-glow` (2026-10-20,
    // the «premium» audit) made cards opaque and the page ground one glow — each
    // resolves to a different role or alpha per theme. That edit is the point, not
    // an inconvenience. 100 when `--key-fg-rgb` (2026-10-24, ADR-0071) made the
    // musical key the second brand colour — rose in dark, a deeper rose in light.
    // 105 when the five `--group-*-rgb` hues (2026-11-12, ADR-0086) gave each Jóvenes
    // group a colour — bright on navy in dark, deepened for white cards in light.
    // 106 when `--chord-fg-rgb` (2026-12-26) gave a chart's chords a colour of their own.
    // 109 when `--brand-rgb`, `--on-brand-rgb` and `--brand-edge-rgb` (2026-12-26) made the cyan the fill of
    // both themes: in light every accent-filled control was navy.
    // 127 with «Bloque con luz» (2.0): the day, ministry, tempo, team and fill roles, and the three day glows.
    const root = customProperties(css.slice(css.indexOf(":root {"), css.indexOf("\n}", css.indexOf(":root {"))));
    const light = customProperties(lightBlock(css) ?? "");
    const rootColour = [...root].filter((p) => isColourProperty(p, css));
    expect(light.size).toBe(rootColour.length);
    // 128 when the two bars became glass: `--glass-ground` and `--glass-solid` in, `--atmosphere-glow` out.
    expect(light.size).toBe(128);
  });

  it("FIRES on a synthetic .light block with a missing counterpart (the fire-proof)", () => {
    const synthetic = `
      :root { --brand-beam: 18 200 244; --brand-frost: 215 231 246; --brand-radius-panel: 16px; }
      .light { --brand-beam: 0 100 200; }
    `;
    // --brand-frost has no counterpart; --brand-radius-panel is non-colour and must
    // NOT be demanded, or the guard would insist on a nonsensical light radius.
    const v = parityViolations(synthetic);
    expect(v).toEqual([":root declares --brand-frost with no .light counterpart"]);
  });

  it("FIRES in the other direction too — a .light-only property is undefined in dark", () => {
    const synthetic = `
      :root { --brand-beam: 18 200 244; }
      .light { --brand-beam: 0 100 200; --brand-invented: 1 2 3; }
    `;
    expect(parityViolations(synthetic)).toEqual([".light declares --brand-invented with no :root counterpart"]);
  });

  it("the allowlist starts EMPTY — colour scoping already excludes the non-colour four", () => {
    // `--brand-signal` must never be allowlisted: it is a colour Child B retires, and
    // allowlisting a colour as "theme-invariant" is the drift class this guard catches.
    expect(isColourProperty("--brand-signal", css)).toBe(true);
    for (const n of NON_COLOUR) expect(isColourProperty(n, css)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Step 5 — the `.light` branch, and its source order
// ---------------------------------------------------------------------------

describe("brand.css — the .light colour-scheme branch", () => {
  const css = read("app/brand.css");

  it("declares color-scheme on both :root and .light", () => {
    expect(rootBlock(css)).toMatch(/color-scheme:\s*dark/);
    expect(lightBlock(css)).toMatch(/color-scheme:\s*light/);
  });

  it("declares .light AFTER :root — equal specificity makes source order the whole override", () => {
    // Both selectors are (0,1,0). A `.light` block placed above `:root` passes every
    // other gate in this file and themes nothing.
    expect(css.indexOf(".light")).toBeGreaterThan(css.indexOf(":root"));
  });
});
