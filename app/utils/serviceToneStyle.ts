// A worship service's day as COLOUR on its card (ADR-0088): the solid head of the date tile and
// the light in the card's corner (`band` and `glow`; a rail until «Bloque con luz») — the two
// parts of ONE device, the day's mark. Nothing else on the card takes the
// hue (ADR-0059's rule stands: an amber wash behind a Saturday read as a warning). The same three hues the agenda has always given the
// week — Saturday amber, Sunday the app's cyan, a special service the info blue (`TONE_RAIL`,
// ADR-0059/0067) — now spelled as the five-part tone the Jóvenes cards read (`AudienceTone`,
// ADR-0086), so `DateTile` draws a service and a meeting with one component.
//
// «Bloque con luz» (2.0): each day has a colour of its OWN with that one job: Saturday coral,
// Sunday blue, a special service orchid, Kids mint, Jóvenes yellow. Amber is back to meaning
// «falta» only and cyan «se toca», so a Saturday no longer reads as a warning. `SERVICE_BLOCK`
// is the solid block a service opens with (same fill in both themes, dark words on it) and the
// light it throws on what is under it.
//
// A tone is the DAY's identity, never a state: «tú» keeps the one green, a warning keeps its
// own amber mark with an icon beside it. Kids and Jóvenes days stay neutral here, as on the
// rail: another ministry's day, not a fourth kind of worship service.
//
// NEUTRAL — no React — so a Server Component may read it (ADR-0028). Every class is spelled
// whole: Tailwind reads this file as text.

import type { Tone } from "./agenda";
import type { AudienceTone } from "./jovenesGroupStyle";

export type ServiceToneStyle = AudienceTone;

export const SERVICE_TONE: Record<Tone, ServiceToneStyle> = {
  sun: {
    chip: "border-day-sun/35 bg-day-sun/[0.14] text-day-sun",
    solid: "bg-day-sun",
    ink: "text-day-sun",
    wash: "bg-day-sun/[0.16]",
    edge: "border-day-sun",
    band: "bg-day-sun-fill text-on-day",
    glow: "var(--day-sun-glow)",
  },
  sat: {
    chip: "border-day-sat/35 bg-day-sat/[0.14] text-day-sat",
    solid: "bg-day-sat",
    ink: "text-day-sat",
    wash: "bg-day-sat/[0.16]",
    edge: "border-day-sat",
    band: "bg-day-sat-fill text-on-day",
    glow: "var(--day-sat-glow)",
  },
  special: {
    chip: "border-day-special/35 bg-day-special/[0.14] text-day-special",
    solid: "bg-day-special",
    ink: "text-day-special",
    wash: "bg-day-special/[0.16]",
    edge: "border-day-special",
    band: "bg-day-special-fill text-on-day",
    glow: "var(--day-special-glow)",
  },
  kids: {
    chip: "border-ministry-kids/35 bg-ministry-kids/[0.14] text-ministry-kids",
    solid: "bg-ministry-kids",
    ink: "text-ministry-kids",
    wash: "bg-ministry-kids/[0.16]",
    edge: "border-ministry-kids",
    band: "bg-ministry-kids text-surface-base",
    glow: "rgb(var(--ministry-kids-rgb) / 0.20)",
  },
  jovenes: {
    chip: "border-ministry-jovenes/35 bg-ministry-jovenes/[0.14] text-ministry-jovenes",
    solid: "bg-ministry-jovenes",
    ink: "text-ministry-jovenes",
    wash: "bg-ministry-jovenes/[0.16]",
    edge: "border-ministry-jovenes",
    band: "bg-ministry-jovenes-fill text-on-day",
    glow: "rgb(var(--ministry-jovenes-fill-rgb) / 0.20)",
  },
};

/** The «tú» chip: one signal on every surface, the app's one green. */
export const MINE_CHIP =
  "inline-flex items-center gap-1.5 rounded-full border border-positive-fg/35 bg-positive-fg/10 px-2.5 py-0.5 font-label text-[12px] text-positive-fg";

const CHIP = "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-label text-[12px]";

/** «En 3 días» as a quiet chip beside it. */
export const COUNTDOWN_CHIP = `${CHIP} border-ink/[0.16] text-ink-muted`;
/** The countdown's two louder looks, the same on the three apps: under an hour to go, and «En curso». */
export const COUNTDOWN_LOUD = {
  soon: `${CHIP} border-accent/40 text-accent`,
  running: `${CHIP} border-positive-fg/40 bg-positive-fg/15 text-positive-fg`,
} as const;

/** The day's solid block and its light. `block` paints a ground whose words are `text-on-day`;
 *  `glow` is a CSS colour for the light under it (`--day-*-glow`, weaker where the hue is brighter). */
export const SERVICE_BLOCK: Record<Tone, { block: string; glow: string }> = {
  sun: { block: "bg-day-sun-fill", glow: "var(--day-sun-glow)" },
  sat: { block: "bg-day-sat-fill", glow: "var(--day-sat-glow)" },
  special: { block: "bg-day-special-fill", glow: "var(--day-special-glow)" },
  kids: { block: "bg-ministry-kids", glow: "rgb(var(--ministry-kids-rgb) / 0.22)" },
  jovenes: { block: "bg-ministry-jovenes-fill", glow: "rgb(var(--ministry-jovenes-fill-rgb) / 0.22)" },
};
