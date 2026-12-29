// WCAG contrast guard for the light theme (Child D).
//
// The dark theme never needed this: near-black surfaces make almost any foreground
// pass. Light mode is the opposite — 28 of the 64 roles failed 4.5:1 on a light
// surface at their dark values, including `positive-fg` at 1.01:1 and `warning-strong`
// at 1.15:1. Those are not "a bit low", they are invisible.
//
// So every light value here was hand-picked and then CHECKED, and this file is the
// check. It reads the real `.light` block rather than a copy, so a value edited in
// `brand.css` is measured, not a stale duplicate of it.
//
// WHAT THIS DOES NOT CLAIM. Passing here means a role's colour has enough contrast
// against the surface it is *expected* to sit on. It cannot know that a particular
// element actually uses that pairing — a `text-warning-fg` on a `bg-negative-surface`
// would pass this file and still be unreadable. That is what the theme gallery and a
// human eye are for. This guard catches the systematic failure, not the local one.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CSS = readFileSync(path.join(REPO_ROOT, "app/brand.css"), "utf8");

/** The `.light` block's triplets, read from source so this cannot drift from it. */
function lightRoles(): Map<string, [number, number, number]> {
  const start = CSS.indexOf(".light {");
  const block = CSS.slice(start, CSS.indexOf("\n}", start));
  const out = new Map<string, [number, number, number]>();
  for (const m of block.matchAll(/--([a-z0-9-]+)-rgb:\s*(\d{1,3}) (\d{1,3}) (\d{1,3});/gi)) {
    out.set(m[1], [+m[2], +m[3], +m[4]]);
  }
  return out;
}

const relLum = ([r, g, b]: number[]) => {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

const contrast = (a: number[], b: number[]) => {
  const [l1, l2] = [relLum(a), relLum(b)];
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

/** The `:root` triplets, for checking that a pairing survives in BOTH themes. */
function darkRoles(): Map<string, [number, number, number]> {
  const start = CSS.indexOf(":root {");
  const block = CSS.slice(start, CSS.indexOf("\n}", start));
  const out = new Map<string, [number, number, number]>();
  for (const m of block.matchAll(/--([a-z0-9-]+)-rgb:\s*(\d{1,3}) (\d{1,3}) (\d{1,3});/gi)) {
    out.set(m[1], [+m[2], +m[3], +m[4]]);
  }
  return out;
}

const LIGHT = lightRoles();

// `darkRoles()` already existed above — it was written for pairing checks and then
// never used by the mono guard, which is precisely how the dark scale drifted.
const DARK = darkRoles();
const page = () => LIGHT.get("surface-base")!;

/**
 * Roles used as a FOREGROUND somewhere in `app/**` — `text-`, `fill-`, `stroke-`,
 * `placeholder-`. Derived once and listed explicitly rather than re-grepped at test
 * time: a grep would silently shrink if a usage disappeared, taking the assertion with
 * it, which is the "count marches to zero by succeeding" trap this repo has hit twice.
 */
const FOREGROUND_ON_PAGE = [
  "accent", "ink", "ink-muted", "ink-dim",
  "warning-fg", "info-fg", "positive-fg", "negative-fg", "key-fg",
  "mono-200", "mono-300", "mono-400", "mono-500", "mono-600", "mono-700",
  "negative-faint", "negative-soft", "negative-muted",
  "warning-faint", "warning-soft", "warning-strong",
  "recency-faint", "recency-soft", "recency-strong",
  "positive-soft", "positive-strong",
  "availability-faint", "availability-soft", "availability-strong",
  "badge-violet-fg", "badge-azure-fg",
  "chart-lead", "chart-bgv", "chart-coro", "chart-especial", "chart-instr", "chart-foh",
  // The Jóvenes group hues (ADR-0086). On the page here; on their own wash, where the chip and
  // the date leaf actually put them, in the «group hues» block below.
  "group-otro-nivel", "group-invencibles", "group-emprendedores", "group-adrenalin", "group-guerreras",
] as const;

/**
 * Foregrounds that never touch the page — they sit on a FILLED chip or badge, so the
 * page is the wrong reference and would fail them for the wrong reason.
 *
 * This started as "two roles, always on `accent`", and that shape is what let a real
 * defect ship green. Child D pointed `text-surface-base` at four different fills, and
 * only one of them was `accent`: the pending-count badge sits on `recency-fg`, a MID
 * gold in light, where near-white measures 2.63:1 — worse than the `text-black` it
 * replaced (7.15:1). Measuring against `accent` alone said nothing about it.
 *
 * So the ground is named per site. Adding a `text-<role>` on a new fill means adding a
 * row here; that is the cost of the guard being able to see it at all.
 */
const FOREGROUND_ON_FILL: ReadonlyArray<readonly [string, string, string]> = [
  ["surface-base", "accent", "SongSheet.tsx:223 — current-song chip"],
  ["on-brand", "brand", "every brand fill: Button primary/roundCta, SegmentedControl's thumb, Checkbox, DAY_CELL_SELECTED"],
  ["surface-sunken", "accent", "ChordChart.tsx:183 — selected key"],
  ["surface-base", "warning-fg", "ImpersonationBanner.tsx:160"],
  ["scrim", "recency-fg", "ProposalsPanel.tsx:573 — pending count"],
  ["surface-base", "group-otro-nivel", "jovenes/AudienceChips.tsx — the monogram on the group's solid"],
  ["surface-base", "group-invencibles", "jovenes/AudienceChips.tsx — the monogram on the group's solid"],
  ["surface-base", "group-emprendedores", "jovenes/AudienceChips.tsx — the monogram on the group's solid"],
  ["surface-base", "group-adrenalin", "jovenes/AudienceChips.tsx — the monogram on the group's solid"],
  ["surface-base", "group-guerreras", "jovenes/AudienceChips.tsx — the monogram on the group's solid"],
];

describe("light theme — WCAG AA contrast", () => {
  it("declares a light value for every role this file measures", () => {
    const measured = [...FOREGROUND_ON_PAGE, ...FOREGROUND_ON_FILL.flatMap(([r, g]) => [r, g])];
    const missing = measured.filter((r) => !LIGHT.has(r));
    expect(missing, "a measured role vanished from .light").toEqual([]);
  });

  it.each(FOREGROUND_ON_PAGE)("`%s` clears 4.5:1 against the page in light", (role) => {
    const ratio = contrast(LIGHT.get(role)!, page());
    expect(ratio, `${role} is ${ratio.toFixed(2)}:1 on the light page`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(FOREGROUND_ON_FILL)("`%s` clears 4.5:1 on `%s` (%s)", (role, ground) => {
    const ratio = contrast(LIGHT.get(role)!, LIGHT.get(ground)!);
    expect(ratio, `${role} on ${ground} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
  });

  it("checks the DARK side of those pairings too — a fill inverts, the text on it may not", () => {
    // `text-scrim` on `bg-recency-fg` is the case that motivated this: black on gold is
    // strong in BOTH themes, which is what makes it the right anchor. A role that only
    // worked in light would be half a fix.
    const dark = darkRoles();
    for (const [role, ground] of FOREGROUND_ON_FILL) {
      const ratio = contrast(dark.get(role)!, dark.get(ground)!);
      expect(ratio, `${role} on ${ground} is ${ratio.toFixed(2)}:1 in DARK`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("the calendar cell's numbers clear 4.5:1 on the card ground in BOTH themes (ADR-0067)", () => {
    // `--surface-card` is composed (white in light, raised-alt navy in dark), so the
    // on-fill table above — one ground role for both themes — cannot carry it. The
    // «tú» number is `positive-fg` TEXT a member must read (it was a 4 px dot before
    // 2026-10-22), and the lit cell's number is `ink`.
    for (const [theme, selector, roles] of [["light", ".light {", LIGHT], ["dark", ":root {", darkRoles()]] as const) {
      const start = CSS.indexOf(selector);
      const block = CSS.slice(start, CSS.indexOf("\n}", start));
      const ground = block.match(/--surface-card:\s*rgb\(var\(--([a-z0-9-]+)-rgb\)\)/)?.[1];
      expect(ground, `--surface-card must be a plain rgb(var()) token in ${selector}`).toBeDefined();
      for (const role of ["positive-fg", "ink"]) {
        const ratio = contrast(roles.get(role)!, roles.get(ground!)!);
        expect(ratio, `${role} on surface-card (${ground}) is ${ratio.toFixed(2)}:1 in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("a brand fill's edge clears 3:1 against the page and a card, and the fill is one colour in both themes", () => {
    const dark = darkRoles();
    for (const [theme, roles, card] of [["light", LIGHT, "surface-raised"], ["dark", dark, "surface-raised-alt"]] as const) {
      for (const ground of ["surface-base", card]) {
        const ratio = contrast(roles.get("brand-edge")!, roles.get(ground)!);
        expect(ratio, `brand-edge on ${ground} is ${ratio.toFixed(2)}:1 in ${theme}`).toBeGreaterThanOrEqual(3);
      }
    }
    expect(LIGHT.get("brand")).toEqual(dark.get("brand"));
    expect(LIGHT.get("on-brand")).toEqual(dark.get("on-brand"));
  });

  it("a chart's chords clear 4.5:1 on every ground a chart sits on, in both themes", () => {
    // The page (and Atril), the sheet's card, and the neutral ink wash `ChordChart` lays over either (cyan until «Bloque con luz»).
    const mix = (top: number[], under: number[], a: number) => top.map((c, i) => c * a + under[i] * (1 - a));
    const wash = Number(readFileSync(path.join(REPO_ROOT, "app/components/ChordChart.tsx"), "utf8").match(/data-chart=""\s+className="[^"]*bg-ink\/\[(0\.\d+)\]/)![1]);
    for (const [theme, roles, card] of [["light", LIGHT, "surface-raised"], ["dark", darkRoles(), "surface-raised-alt"]] as const) {
      const chord = roles.get("chord-fg")!;
      for (const ground of ["surface-base", card]) {
        for (const under of [roles.get(ground)!, mix(roles.get("ink")!, roles.get(ground)!, wash)]) {
          const ratio = contrast(chord, under);
          expect(ratio, `chord-fg on ${ground} is ${ratio.toFixed(2)}:1 in ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      // The reason it exists: in light the accent is a shade from the words' own ink. In dark the
      // chords are a pale sky since «Bloque con luz» (cyan is only what can be pressed), told from
      // the words by hue and by their own line, so the gap is asked of light alone.
      if (theme === "light") expect(contrast(chord, roles.get("ink")!), theme).toBeGreaterThan(1.5);
    }
  });

  it("each Jóvenes group hue clears 4.5:1 on its OWN wash over the card, in both themes (ADR-0086)", () => {
    // Where the hue is actually read: the audience chip and the date leaf's weekday band are the
    // hue as TEXT on a tint of the same hue over `--surface-card`. A tint of itself always costs
    // contrast, so the page row above would pass a colour that fails here (teal did, at 4.49:1).
    // The alpha is read from the one file that spells those classes, so a deeper wash is measured.
    const style = readFileSync(path.join(REPO_ROOT, "app/utils/jovenesGroupStyle.ts"), "utf8");
    const washes = [...style.matchAll(/bg-group-[a-z-]+\/\[(0\.\d+)\]/g)].map((m) => Number(m[1]));
    expect(washes.length, "no group wash found in jovenesGroupStyle.ts").toBeGreaterThan(0);
    const alpha = Math.max(...washes);
    for (const [theme, selector, roles] of [["light", ".light {", LIGHT], ["dark", ":root {", darkRoles()]] as const) {
      const start = CSS.indexOf(selector);
      const block = CSS.slice(start, CSS.indexOf("\n}", start));
      const ground = roles.get(block.match(/--surface-card:\s*rgb\(var\(--([a-z0-9-]+)-rgb\)\)/)![1])!;
      const groups = [...roles.keys()].filter((r) => r.startsWith("group-"));
      expect(groups.length, `no group hue in ${selector}`).toBe(5);
      for (const role of groups) {
        const hue = roles.get(role)!;
        const wash = hue.map((v, i) => v * alpha + ground[i] * (1 - alpha));
        const ratio = contrast(hue, wash);
        expect(ratio, `${role} on its ${alpha} wash is ${ratio.toFixed(2)}:1 in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("the Jóvenes state pills clear 4.5:1 on their own wash over the card, in both themes", () => {
    // `MeetingState`: «Publicada» and «Borrador» are a word on a 10 % tint of the state's colour.
    // The draft shipped to review as `warning-strong` and measured 4.25:1 in light — a pair no
    // table above could see, because its ground is neither the page nor a solid fill. The pairs
    // are read from the component, so a new ink or a deeper wash is measured, not assumed.
    const src = readFileSync(path.join(REPO_ROOT, "app/components/jovenes/MeetingState.tsx"), "utf8");
    const pairs = [...src.matchAll(/bg-([a-z-]+)\/(\d+) text-([a-z-]+)/g)].map((m) => ({ wash: m[1], alpha: Number(m[2]) / 100, ink: m[3] }));
    expect(pairs.map((p) => p.ink), "MeetingState's two pills were not found").toHaveLength(2);
    for (const [theme, selector, roles] of [["light", ".light {", LIGHT], ["dark", ":root {", darkRoles()]] as const) {
      const start = CSS.indexOf(selector);
      const block = CSS.slice(start, CSS.indexOf("\n}", start));
      const ground = roles.get(block.match(/--surface-card:\s*rgb\(var\(--([a-z0-9-]+)-rgb\)\)/)![1])!;
      for (const { wash, alpha, ink } of pairs) {
        const tint = roles.get(wash)!.map((v, i) => v * alpha + ground[i] * (1 - alpha));
        const ratio = contrast(roles.get(ink)!, tint);
        expect(ratio, `${ink} on ${wash}/${alpha * 100} is ${ratio.toFixed(2)}:1 in ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps the surface hierarchy the right way round", () => {
    // In dark the page is the DARKEST surface; in light it must be the LIGHTEST, or
    // panels disappear into it. This is the invariant the one deviation from the
    // recorded evidence exists to preserve.
    const L = (r: string) => relLum(LIGHT.get(r)!);
    expect(L("surface-base")).toBeGreaterThan(L("surface-raised-alt"));
    expect(L("surface-raised-alt")).toBeGreaterThan(L("surface-sunken"));
    expect(L("accent-deep")).toBeLessThan(L("accent")); // "deep" must mean deeper
  });

  it("the mono scale is a SCALE — monotonic, with no two steps the same", () => {
    // Both failures happened in a first draft and neither is visible by eye in a table:
    // `mono-300` and `mono-500` were assigned the same value, and `mono-500` sat lighter
    // than `mono-400`, so the ramp doubled back on itself. A scale that is not ordered
    // is not a scale, and six of its seven steps are used as body text.
    //
    // The order INVERTS between themes and that is correct: in dark a higher number is
    // darker, in light a higher number is lighter. What must hold is that the ordering
    // is strict in each.
    // AND IT NOW CHECKS BOTH, which this comment always claimed. Until 2026-08-12
    // it read only `LIGHT` — so the dark scale was never ordered by anything, and
    // dark `mono-500`/`mono-600` sat at 4.09:1 and 2.62:1 against a 4.5 floor
    // across 233 and 64 body-text uses. A guard whose comment promises more than
    // it checks is worse than no guard: it is a green tick over an unchecked thing.
    const shades = [200, 300, 400, 500, 600, 700, 800] as const;

    for (const [theme, roles, lighterWithNumber] of [
      ["light", LIGHT, true],
      ["dark", DARK, false],
    ] as const) {
      const vals = shades.map((s) => roles.get(`mono-${s}`)!);
      expect(
        new Set(vals.map((v) => v.join(","))).size,
        `two mono steps share a value in ${theme}`,
      ).toBe(shades.length);

      const lums = vals.map(relLum);
      for (let i = 1; i < lums.length; i++) {
        const [a, b] = [lums[i - 1], lums[i]];
        expect(
          lighterWithNumber ? b > a : b < a,
          `${theme}: mono-${shades[i]} is not ${lighterWithNumber ? "lighter" : "darker"} than mono-${shades[i - 1]}`,
        ).toBe(true);
      }
    }
  });

  it("the mono steps used as BODY TEXT clear AA in dark too", () => {
    // 200-600 are text roles; 700 and 800 are surface/border roles on dark and are
    // deliberately below the floor. This is the assertion that would have caught
    // the 2.62:1 the theme gallery eventually surfaced.
    const base = DARK.get("surface-base")!;
    for (const s of [200, 300, 400, 500, 600] as const) {
      const r = contrast(DARK.get(`mono-${s}`)!, base);
      expect(
        r,
        `dark mono-${s} is ${r.toFixed(2)}:1 on surface-base; body text needs 4.5`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("FIRE-PROOF: catches a role that does not clear the bar", () => {
    // Without this the suite above is a set of assertions nobody has seen fail.
    // `#00bfff` on the light page is 1.36:1 — the exact value Child A5 measured as
    // failing, and the reason light mode could not simply reuse the dark accent.
    const ratio = contrast([0, 191, 255], page());
    expect(ratio).toBeLessThan(4.5);
  });
});

// ---------------------------------------------------------------------------
// The availability pill's PRESSED fill (Button's `pill` `tone="availability"` —
// the grid's «Seleccionar fechas» ⇄ «Listo» toggle until design pass C made it a
// primary `MarkDaysButton`, 2026-10-22; no consumer now), pinned by file because it
// composites a SOLID text role over an
// ALPHA-tinted background (`aria-pressed:bg-availability-fg/20`) — neither
// FOREGROUND_ON_FILL above (two solid roles) nor the alpha-text guard below
// (alpha on the TEXT, not the fill) can see this shape.
// ---------------------------------------------------------------------------
describe("the availability pill's pressed fill (Button tone=\"availability\")", () => {
  it("text-availability-soft clears 4.5:1 on bg-availability-fg/20, in both themes", () => {
    // `availability-strong` was the first choice and fails here — 3.67:1 in
    // light — which is why the pill uses `soft`, not `strong` (fix round 1).
    for (const [theme, roles] of [["dark", DARK], ["light", LIGHT]] as const) {
      const fg = roles.get("availability-fg")!;
      const base = roles.get("surface-base")!;
      const fill = fg.map((c, i) => c * 0.2 + base[i] * 0.8) as [number, number, number];
      const r = contrast(roles.get("availability-soft")!, fill);
      expect(
        r,
        `availability-soft on bg-availability-fg/20 is ${r.toFixed(2)}:1 in ${theme}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

// ---------------------------------------------------------------------------
// The two control affordances, pinned in BOTH themes.
//
// These existed as `ink-dim/70` (placeholder) and `ink-dim/25` (input border)
// and were measured failing in both themes on the sign-in page — the one screen
// every member sees before they can see anything else:
//
//   placeholder   3.55:1 dark   3.09:1 light   against 4.5 (WCAG 1.4.3)
//   input border  1.46:1 dark   1.42:1 light   against 3.0 (WCAG 1.4.11)
//
// They are composed tokens now, so the ratio is a property of the token rather
// than of each call site, and pinning it here means a future alpha tweak has to
// argue with a number instead of slipping through.
//
// The border matters as much as the text: those fields carry no affordance other
// than the border, so a member cannot tell where the control is without it.
// ---------------------------------------------------------------------------

/** Both blocks' triplets — the light guard above reads only `.light`. */
function rolesIn(selector: string): Map<string, [number, number, number]> {
  const start = CSS.indexOf(selector);
  const block = CSS.slice(start, CSS.indexOf("\n}", start));
  const out = new Map<string, [number, number, number]>();
  for (const m of block.matchAll(/--([a-z0-9-]+)-rgb:\s*(\d+)\s+(\d+)\s+(\d+)\s*;/g)) {
    out.set(m[1], [Number(m[2]), Number(m[3]), Number(m[4])]);
  }
  return out;
}

/**
 * The role and alpha a composed token bakes, read from WITHIN a given block.
 *
 * Reading them from the whole file returns the `:root` declaration every time,
 * because `String.match` without `g` stops at the first hit. The light half of
 * this guard was then measuring the dark declaration's alpha — so a `.light`
 * block that softened `--placeholder` to something unreadable would have stayed
 * green, which is precisely the thing the block below claims to prevent.
 */
function bakedIn(selector: string, token: string): { role: string; alpha: number } {
  const start = CSS.indexOf(selector);
  const block = CSS.slice(start, CSS.indexOf("\n}", start));
  const m = block.match(new RegExp(`--${token}:\\s*rgb\\(var\\(--([a-z0-9-]+)-rgb\\)\\s*/\\s*([0-9.]+)\\)`));
  if (!m) throw new Error(`--${token} is not declared as a composed rgb()/alpha token in ${selector}`);
  return { role: m[1], alpha: Number(m[2]) };
}

describe("control affordances clear WCAG in BOTH themes", () => {
  it.each([
    ["placeholder", 4.5, "WCAG 1.4.3 — placeholder text"],
    ["edge-control", 3.0, "WCAG 1.4.11 — the only affordance these inputs have"],
  ])("%s", (token, required, why) => {
    for (const [theme, selector] of [["dark", ":root {"], ["light", ".light {"]] as const) {
      const { role, alpha } = bakedIn(selector, token);
      const roles = rolesIn(selector);
      const fg = roles.get(role);
      // Not just `surface-base`. The ratio is a property of the token AND its
      // ground, and the light `surface-sunken` is the tightest realistic one —
      // an input placed there is the case a base-only guard would miss.
      const ground = roles.get("surface-base");
      expect(fg, `--${role}-rgb must exist in ${selector}`).toBeDefined();
      expect(ground).toBeDefined();

      // Composite the token over the page wash before measuring — reading a
      // translucent value as opaque is the mistake that made this whole class of
      // failure invisible for so long.
      const composited = fg!.map((c, i) => c * alpha + ground![i] * (1 - alpha)) as
        [number, number, number];
      const r = contrast(composited, ground!);

      expect(
        r,
        `--${token} is ${r.toFixed(2)}:1 in ${theme} against --surface-base; ` +
          `needs ${required} (${why}). It was raised here after a measured failure — ` +
          `if you are lowering the alpha, you are undoing that.`,
      ).toBeGreaterThanOrEqual(required);
    }
  });
});

// ---------------------------------------------------------------------------
// Alpha-modified TEXT roles, measured in both themes.
//
// `text-negative-fg/70` measured 3.91:1 dark and 3.98:1 light against a 4.5
// floor — while `negative-fg` at full alpha is 7.15 and 7.00. The role was never
// the problem; the modifier was, on the smallest text in the component.
//
// CLAUDE.md already bans an opacity modifier on a COMPOSED token, because it
// double-applies a baked alpha. This is the neighbouring hazard on a BASE role,
// where the modifier is legal, does exactly what it says, and quietly walks the
// text under the threshold. Nothing was checking it.
// ---------------------------------------------------------------------------
describe("alpha-modified text roles still clear AA, in both themes", () => {
  /**
   * Every `text-<role>/<alpha>` in app/ — ALL roles, not just `-fg`.
   *
   * The first version of this guard matched `[a-z0-9-]*-fg` only, so it tested 5
   * of the 38 pairs in the tree and reported green while `text-accent/60` sat at
   * 3.92:1 across 13 sites — the same defect, same magnitude, as the
   * `text-negative-fg/70` it was written to catch. A guard whose docstring
   * promises more than its regex delivers is the exact failure this file's mono
   * guard was fixed for, two describes above.
   */
  function alphaTextRoles(): Array<{ role: string; alpha: number; file: string }> {
    const out: Array<{ role: string; alpha: number; file: string }> = [];
    const walk = (dir: string): string[] => {
      const acc: string[] = [];
      for (const e of readdirSync(path.join(REPO_ROOT, dir))) {
        const rel = path.join(dir, e);
        if (rel.includes("__tests__")) continue;
        if (statSync(path.join(REPO_ROOT, rel)).isDirectory()) acc.push(...walk(rel));
        else if (/\.tsx?$/.test(e)) acc.push(rel);
      }
      return acc;
    };
    for (const file of walk("app")) {
      const src = readFileSync(path.join(REPO_ROOT, file), "utf8");
      for (const m of src.matchAll(/\btext-([a-z][a-z0-9-]+)\/(\d{1,3})\b/g)) {
        out.push({ role: m[1], alpha: Number(m[2]) / 100, file });
      }
    }
    return out;
  }

  /**
   * Sites where a low ratio is the POINT — an empty slot, a separator glyph, a
   * disabled control. Each needs naming here, deliberately, rather than being
   * excluded by a regex that happens not to match it. WCAG exempts inactive
   * controls and pure decoration; it does not exempt "we did not check".
   */
  /**
   * Exemptions, keyed `role/alpha@file` — NOT by token alone.
   *
   * A bare `accent/50` key exempts that utility EVERYWHERE, so the reason written
   * for one site silently covers the next one someone writes. Keying by file means
   * a second occurrence has to be judged on its own merits, which is the whole
   * point of an exemption having a reason.
   */
  const DECORATIVE = new Set<string>([
    // Not text. WCAG 1.4.11 applies at 3:1, not 1.4.3 at 4.5.
    //   (/biblioteca's console glyph, `accent/65`, left this list on 2026-10-24: the
    //   search is a hairline line whose glass inherits `text-ink-dim` — ADR-0070.)
    "mono-600/50@app/(client)/me/propose/[roleId]/ProposalEditor.tsx",
    "accent/50@app/(client)/me/propose/[roleId]/ProposalEditor.tsx",
    //   the proposal editor's medley toggle, linked/unlinked — ProposalEditor's
    //   only since 2026-10-23: bloque 6 moved SetlistEditor's twin onto the house
    //   pill, whose pressed colours live in Button.tsx, and its `mono-700/40` /
    //   `accent/40` pair left with it. An earlier version of this comment
    //   called these "inactive user interface components" under 1.4.3 — WRONG:
    //   1.4.3's exemption means DISABLED, and these toggles are enabled and
    //   clickable in their off state. The real reason is that the off branch
    //   renders only <ChainLinkIcon>; the <span>medley</span> is gated behind
    //   `linked`. They colour an ICON, never text. Same category as the glyph
    //   above. (Their non-text 3:1 compliance is unmeasured — nothing in this
    //   repo checks 1.4.11 yet, and that is a real gap, named rather than hidden.)
  ]);

  /**
   * PRE-EXISTING FAILURES — a ratchet, not an absolution.
   *
   * Widening this guard from `-fg`-only to every role took it from 5 pairs to 38
   * and surfaced 14 that are below AA today. They are NOT fixed here: each needs a
   * per-site judgement (is this a disabled control, a decorative glyph, or real
   * text?) that cannot be made from a token name, and guessing at fourteen of them
   * in one pass is how you ship a regression while claiming an accessibility fix.
   *
   * What this list does is stop the bleeding: anything NOT on it must pass, so no
   * new alpha-modified text can drop below AA. Removing an entry is the unit of
   * work — measure the site, decide decorative-or-not, fix or move it to
   * DECORATIVE above with a reason.
   *
   * Ratios are dark/light on surface-base at the time of writing.
   */
  const KNOWN_FAILING = new Set<string>([
    // EMPTY, and that is the point.
    //
    // This carried 14 entries when the guard was widened from `-fg`-only to every
    // role. All 14 were then opened, read in context, and resolved: the ones that
    // carried information — a track's musical key, a member's name and alias, body
    // paragraphs, an author byline, tab labels, a "Copiar a todo el mes" button —
    // were raised to the minimum alpha clearing AA in BOTH themes. The ones that
    // did not are in DECORATIVE above, each with the reason it is exempt.
    //
    // Keep this list empty. If an entry is ever added, it is a promise to come
    // back, and the assertion below makes a broken promise fail loudly.
  ]);

  const key = (f: { role: string; alpha: number }) =>
    `${f.role}/${Math.round(f.alpha * 100)}`;
  const siteKey = (f: { role: string; alpha: number; file: string }) =>
    `${key(f)}@${f.file}`;
  const all = alphaTextRoles();
  const found = all.filter(
    (f) => !DECORATIVE.has(siteKey(f)) && !KNOWN_FAILING.has(key(f)),
  );

  it("finds the pattern at all — otherwise this guard is vacuous", () => {
    expect(all.length).toBeGreaterThan(0);
    expect(found.length, "everything is exempted; the guard checks nothing").toBeGreaterThan(0);
  });

  it("every DECORATIVE exemption still names a real site", () => {
    // The same ratchet KNOWN_FAILING gets. Without it, an exemption outlives the
    // code it was written for and quietly covers whatever reuses the key.
    const present = new Set(all.map(siteKey));
    const stale = [...DECORATIVE].filter((k) => !present.has(k));
    expect(stale, "these exemptions no longer match any site — remove them").toEqual([]);
  });

  it("the KNOWN_FAILING list only SHRINKS — every entry must still exist in app/", () => {
    // A ratchet that keeps stale entries stops being a ratchet: a role could be
    // deleted and re-added at a worse alpha under the same key. If this fails, the
    // entry was fixed or removed — delete it from the list, do not re-add it.
    const present = new Set(all.map(key));
    const stale = [...KNOWN_FAILING].filter((k) => !present.has(k));
    expect(stale, "these are exempted but no longer used — remove them").toEqual([]);
  });

  it.each([...new Map(found.map((f) => [`${f.role}/${f.alpha}`, f])).values()])(
    "text-$role at alpha $alpha",
    ({ role, alpha, file }) => {
      for (const [theme, roles] of [["dark", DARK], ["light", LIGHT]] as const) {
        const fg = roles.get(role);
        const bg = roles.get("surface-base")!;
        expect(fg, `--${role}-rgb must exist in ${theme}`).toBeDefined();
        const composited = fg!.map((c, i) => c * alpha + bg[i] * (1 - alpha)) as
          [number, number, number];
        const r = contrast(composited, bg);
        expect(
          r,
          `text-${role}/${Math.round(alpha * 100)} is ${r.toFixed(2)}:1 in ${theme} ` +
            `(${file}). The ROLE passes at full alpha — the modifier is what breaks it. ` +
            `Raise the alpha or drop it.`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
});

// ---------------------------------------------------------------------------
// WCAG 1.4.11 — NON-TEXT contrast, at 3:1.
//
// Nothing in this repo checked this until now, which came up twice on the same
// day: the alpha-text guard had to exempt an `<svg>` search glyph because a
// 4.5 text rule does not apply to it, and `visual-verifier` named non-text
// contrast as the largest area its gallery pass did not cover.
//
// SCOPE, AND ITS LIMIT, STATED UP FRONT — this guard covers **icons that carry
// their own colour class**. It does NOT cover:
//
//   - Icons inheriting `currentColor` from an ancestor. CLAUDE.md actively
//     prefers that pattern (a `var()` is not substituted inside an SVG
//     presentation attribute), so a large share of icons colour from a parent
//     and cannot be resolved without rendering.
//   - DECORATIVE borders. 367 alpha border utilities exist across 333 sites, and
//     1.4.11 binds only the ones that ARE the affordance identifying a control.
//     A blanket rule would fire on every card outline and be exempted wholesale.
//     But that objection only defeats a BLANKET rule: borders on
//     `<input|select|textarea>` are the affordance by definition, are the same
//     regex shape as the icon rule below, and need no exemption list — so they
//     ARE guarded, in the describe that follows. An earlier draft of this comment
//     claimed `--edge-control` already covered that job; it is used at 2 of 9
//     control borders, so that was coverage asserted rather than held.
//
// A guard that names what it cannot see is worth more than one that implies
// coverage it does not have — which is the mistake this file has already made
// twice today, in the mono scale and in the alpha-text regex.
// ---------------------------------------------------------------------------
describe("non-text contrast (WCAG 1.4.11, 3:1) — icons with their own colour", () => {
  /** `<svg …>` opening tags that carry a `text-<role>` class themselves. */
  function icons(): Array<{ role: string; alpha: number; file: string; line: number }> {
    const out: Array<{ role: string; alpha: number; file: string; line: number }> = [];
    const SIZE_OR_LAYOUT = new Set([
      "xs", "sm", "base", "lg", "xl", "2xl", "3xl", "left", "center", "right",
      "white", "black", "transparent", "current", "inherit", "wrap", "nowrap",
    ]);
    const walk = (dir: string): string[] => {
      const acc: string[] = [];
      for (const e of readdirSync(path.join(REPO_ROOT, dir))) {
        const rel = path.join(dir, e);
        if (rel.includes("__tests__")) continue;
        if (statSync(path.join(REPO_ROOT, rel)).isDirectory()) acc.push(...walk(rel));
        else if (/\.tsx$/.test(e)) acc.push(rel);
      }
      return acc;
    };
    for (const file of walk("app")) {
      const src = readFileSync(path.join(REPO_ROOT, file), "utf8");
      // Match the whole opening tag, which routinely spans several lines.
      for (const m of src.matchAll(/<svg\b[\s\S]*?>/g)) {
        const cls = /className=\{?["`']([^"`']*)["`']/.exec(m[0]);
        if (!cls) continue;
        for (const c of cls[1].matchAll(/\btext-([a-z][a-z0-9-]+)(?:\/(\d{1,3}))?\b/g)) {
          if (SIZE_OR_LAYOUT.has(c[1])) continue;
          out.push({
            role: c[1],
            alpha: c[2] ? Number(c[2]) / 100 : 1,
            file,
            line: src.slice(0, m.index!).split("\n").length,
          });
        }
      }
    }
    return out;
  }

  /** Names that legitimately resolve to no `--<role>-rgb` triplet. */
  const COMPOSED_OR_NON_COLOUR = new Set<string>([
    // Non-colour text utilities.
    "ellipsis", "balance", "pretty", "justify", "wrap", "nowrap", "clip",
    // Composed tokens bake their own alpha and are not `--<role>-rgb` triplets,
    // so they cannot be composited here. tokenLayer.test.ts owns them.
    "placeholder", "edge-control",
  ]);

  const found = icons();

  it("finds icons at all — otherwise this guard is vacuous", () => {
    expect(found.length).toBeGreaterThan(3);
  });

  it.each([...new Map(found.map((f) => [`${f.role}/${f.alpha}`, f])).values()])(
    "icon text-$role at alpha $alpha",
    ({ role, alpha, file, line }) => {
      // GROUND: the tightest realistic surface, not the page. This file already
      // argued that point for --edge-control and then measured against
      // surface-base anyway; repeating the mistake in the block whose whole
      // thesis is naming what it cannot see would be worse than not writing it.
      // An icon on `surface-sunken` in light is the thin case — text-accent/55
      // measures 3.19 on base there and 2.73 on sunken.
      for (const [theme, roles] of [["dark", DARK], ["light", LIGHT]] as const) {
        const fg = roles.get(role);
        if (!fg) {
          // Do NOT silently continue. A missing role is either a composed token
          // (legitimately out of scope — composed tokens bake their own alpha and
          // are not `-rgb` triplets), a non-colour `text-*` utility, or a TYPO.
          // Skipping all three alike means `text-mono-750` passes in silence.
          expect(
            COMPOSED_OR_NON_COLOUR.has(role),
            `text-${role} on an <svg> at ${file}:${line} names no --${role}-rgb ` +
              `role. If it is a composed token or a non-colour utility, add it to ` +
              `COMPOSED_OR_NON_COLOUR; otherwise it is a typo and colours nothing.`,
          ).toBe(true);
          continue;
        }
      for (const groundName of ["surface-base", "surface-raised", "surface-sunken"] as const) {
          const bg = roles.get(groundName);
          if (!bg) continue;
          const composited = fg.map((c, i) => c * alpha + bg[i] * (1 - alpha)) as
            [number, number, number];
          const r = contrast(composited, bg);
          expect(
            r,
            `icon at ${file}:${line} is ${r.toFixed(2)}:1 in ${theme} on ` +
              `--${groundName}. Non-text UI needs 3:1 (WCAG 1.4.11) — lower than ` +
              `text, but not nothing.`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    },
  );
});


// ---------------------------------------------------------------------------
// 1.4.11 again, for the other half: FORM CONTROL BORDERS.
//
// An `<input>`, `<select>` or `<textarea>` border is not decoration — very often
// it is the only thing marking where the control is, which is why the sign-in
// fields got `--edge-control` in the first place. Those two sites are pinned
// above; these are every other one, and they were unguarded.
// ---------------------------------------------------------------------------
describe("non-text contrast — form control borders (WCAG 1.4.11, 3:1)", () => {
  function controlBorders(): Array<{ role: string; alpha: number; file: string; line: number }> {
    const out: Array<{ role: string; alpha: number; file: string; line: number }> = [];
    const walk = (dir: string): string[] => {
      const acc: string[] = [];
      for (const e of readdirSync(path.join(REPO_ROOT, dir))) {
        const rel = path.join(dir, e);
        if (rel.includes("__tests__")) continue;
        if (statSync(path.join(REPO_ROOT, rel)).isDirectory()) acc.push(...walk(rel));
        else if (/\.tsx$/.test(e)) acc.push(rel);
      }
      return acc;
    };
    for (const file of walk("app")) {
      const src = readFileSync(path.join(REPO_ROOT, file), "utf8");
      for (const m of src.matchAll(/<(?:input|select|textarea)\b[\s\S]*?>/g)) {
        const cls = /className=\{?["`\']([^"`\']*)["`\']/.exec(m[0]);
        if (!cls) continue;
        for (const c of cls[1].matchAll(/\bborder-([a-z][a-z0-9-]+)(?:\/(\d{1,3}))?\b/g)) {
          out.push({
            role: c[1],
            alpha: c[2] ? Number(c[2]) / 100 : 1,
            file,
            line: src.slice(0, m.index!).split("\n").length,
          });
        }
      }
    }
    return out;
  }

  const borders = controlBorders();

  it("finds control borders at all", () => {
    expect(borders.length).toBeGreaterThan(0);
  });

  it.each([...new Map(borders.map((b) => [`${b.role}/${b.alpha}@${b.file}`, b])).values()])(
    "$file border-$role/$alpha",
    ({ role, alpha, file, line }) => {
      for (const [theme, roles] of [["dark", DARK], ["light", LIGHT]] as const) {
        const fg = roles.get(role);
        if (!fg) continue; // composed token — pinned by the edge-control guard
        const bg = roles.get("surface-base")!;
        const composited = fg.map((c, i) => c * alpha + bg[i] * (1 - alpha)) as
          [number, number, number];
        const r = contrast(composited, bg);
        expect(
          r,
          `the border on the control at ${file}:${line} is ${r.toFixed(2)}:1 in ` +
            `${theme}. For a form field the border is frequently the ONLY thing ` +
            `marking where the control is, so 1.4.11 wants 3:1. --edge-control is ` +
            `the token for exactly this.`,
        ).toBeGreaterThanOrEqual(3);
      }
    },
  );
});
