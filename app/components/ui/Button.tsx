// The house button (spec §4, §19.3). NEUTRAL module — no hooks — so Server
// Components render it as JSX and client components pass it handlers.
//
// Seven variants (six replace the ~6 inline spellings the inventory counted across 305
// <button>s; `cta` came later). Physics live in utilities so the 300 adopters carry no JS: press is
// `active:translate-y-px active:scale-[0.985]` over --motion-fast; the primary sheen
// is a brand.css class gated on (hover: hover); focus is always visible.
//
// `cta` is the page's ONE call to action, filled in the accent itself rather than
// `primary`'s deep tint — the hero card's «Ensayar el setlist» (2026-10-21). A
// screen with two of them has no call to action; use `primary` for the rest.
//
// `tone` is the one exception to "pick a variant": the pill's pressed colour and the
// icon variant's destructive hover both live in this file, never in a caller's
// `className`, so two `hover:`/`aria-pressed:` sets can never race on one element.
//
// `busy` is the ONLY loading affordance: aria-busy + disabled + a label swap. Never
// a spinner beside a label that says nothing. A button that can end in `done` is not
// `disabled` while it works, only deaf (`aria-disabled`): a browser drops the focus of
// a control that becomes disabled, and «Guardado» would land on a button nobody is on.
//
// `done` is the end of the same press («Los momentos» D): the button that was pressed says «Guardado» with a
// check, for as long as the caller holds it (`useTransientValue`, `DONE_MS`), and only after the server
// confirmed. It takes no press while it says so, and it is not `disabled`: the focus stays where it was
// and the words read at full strength. Who draws it also keeps a live region with the words, because a
// button's name that changes is not announced everywhere.
//
// `className` is for additive utilities only — never to override padding, radius, or
// colour. Pick a variant or size instead.
//
// Sentence case in the BODY face since 2026-10-27 (Frank: «cambialos», the Admin pass of
// ADR-0070). Until then the button was a label-styled control — Jura, uppercase,
// `tracking-widest` — and every screen of the «millones» pass had to override it
// (`normal-case tracking-normal font-body` on a dozen pills). The mocks set every
// action in the body face at 600, so that is the base now; Jura stays for LABELS
// (`SHEET_TITLE`, field labels, menu rows, toasts), which is where small caps belong.
// Sizes went up with the case — 11/13/13 px uppercase read as 13/15/15 px sentence
// case, the theme's own `xs`/`sm` steps so a scale change moves them too — and
// `leading-tight` keeps the box the height it was, so no adopter's row grew.
// `normal-case`/`tracking-normal` in a caller's `className` is now a no-op.
// Bare `<button>`s that mirror this face (the ones `houseButtonSweep.test.ts`
// keeps, dialog footers and rule-form links) carry the same three utilities.
//
// A disabled button normally takes no pointer events (no hover paint, no press).
// With a `title` it keeps them: the title is the REASON it is disabled («Faltan
// propuestas», «Coro no está disponible en servicios de sábado»), and
// `pointer-events: none` is exactly what stops the browser showing it. The hover
// colours under `disabled:opacity-50` are the price; `:active` never applies to a
// disabled control, so the press stays off.

import Link from "next/link";
import type { ComponentPropsWithoutRef, ReactNode, Ref } from "react";
import { CheckIcon } from "./icons";

/** How long a button says `doneLabel` before it goes back or its surface closes. */
export const DONE_MS = 1500;

export type ButtonVariant = "primary" | "cta" | "secondary" | "ghost" | "danger" | "icon" | "pill" | "round" | "roundCta" | "disclosure";
export type ButtonSize = "sm" | "md" | "lg";
/** The pill's pressed colour — `accent` (the default) or the availability tone. */
export type PillTone = "accent" | "availability";
/** The icon variant's destructive hover. `tone="danger"` on any other variant is ignored. */
export type IconTone = "danger";

const BASE =
  "inline-flex items-center justify-center gap-2 select-none font-body font-semibold leading-tight " +
  "transition-[color,background-color,border-color,transform,box-shadow] duration-fast ease-out-brand " +
  "active:translate-y-px active:scale-[0.985] " +
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-base " +
  "disabled:opacity-50";
/** Off a titled button, so the title (the reason it is disabled) can show. */
const DISABLED_NO_POINTER = "disabled:pointer-events-none";

const VARIANT: Record<ButtonVariant, string> = {
  primary:
    "brand-btn-sheen rounded-lg bg-surface-accent-solid text-on-fill hover:bg-accent-deep/80 dark:hover:bg-accent/30",
  cta: "rounded-xl bg-accent text-surface-base shadow-lg shadow-accent/20 hover:bg-accent/85",
  secondary:
    "rounded-lg border border-surface-accent-30 text-ink hover:border-accent dark:hover:border-surface-accent-30",
  ghost: "rounded-lg text-mono-500 hover:text-accent",
  danger: "rounded-lg bg-negative-surface/60 text-ink hover:bg-negative-border/60",
  icon: "rounded-lg w-9 h-9 p-0 text-mono-500 hover:text-accent hover:bg-surface-lift/5",
  pill: "rounded-full border border-surface-accent-30 text-mono-500 hover:text-accent",
  // The 44 px round playback control of a hairline track row (ADR-0070, Canción):
  // `round` is an idle row's ring, `roundCta` the LOADED row's fill — the one row
  // that differs. Fixed size and no padding, so they take no `size` classes.
  round: "rounded-full h-11 w-11 shrink-0 p-0 border border-ink/[0.28] text-ink hover:border-accent hover:text-accent",
  roundCta: "rounded-full h-11 w-11 shrink-0 p-0 bg-accent text-surface-base shadow-lg shadow-accent/20 hover:bg-accent/85",
  // A round ink pill that OPENS something (Biblioteca's «Filtros · 2» sheet) and
  // can look ARMED. Not `pill`: that one is a toggle and carries `aria-pressed`,
  // which on a control with `aria-haspopup`/`aria-expanded` reads «pressed,
  // collapsed». The armed look keys on `data-active` instead, and its colour
  // pair lives here, never in a caller's `className` (the PILL_TONE reason).
  disclosure:
    "rounded-full border border-ink/[0.18] text-ink hover:border-accent hover:text-accent " +
    "data-[active=true]:border-accent data-[active=true]:text-accent data-[active=true]:bg-accent/10",
};

// The pressed triplet lives entirely in PILL_TONE, never in VARIANT.pill —
// two sources emitting a pressed triplet for the same element left the
// winner decided by Tailwind's emission order, not by which tone was asked
// for. Text is `soft`, not `strong`, on the availability tone — `strong`
// measures 3.67:1 on the pressed fill in light, below the 4.5 floor; `soft`
// clears 5.17:1 light / 9.16:1 dark (`app/utils/__tests__/lightContrast.test.ts` pins it).
const PILL_TONE: Record<PillTone, string> = {
  accent: "aria-pressed:border-accent aria-pressed:text-accent aria-pressed:bg-accent/10",
  availability:
    "aria-pressed:border-availability-strong aria-pressed:text-availability-soft aria-pressed:bg-availability-fg/20",
};

// The `icon` variant's ONE alternative hover, for a destructive row action
// («Eliminar»). It lives here rather than in a caller's `className` for the same
// reason `PILL_TONE` does: a `hover:bg-`/`hover:text-` pair passed as an
// additive class sits beside the variant's own pair and Tailwind's emission
// order, not the tone asked for, decides which one paints.
const ICON_TONE: Record<IconTone, string> = {
  danger: "hover:text-negative-fg hover:bg-negative-surface/40",
};

const SIZE: Record<ButtonSize, string> = {
  sm: "text-xs px-3 py-1",
  md: "text-sm px-4 py-2",
  lg: "text-sm px-4 min-h-[44px]",
};

export function buttonClass(
  variant: ButtonVariant,
  size: ButtonSize,
  extra = "",
  tone: PillTone | IconTone = "accent",
  /** `true` when the control carries a `title`: disabled, it still answers the pointer so the title shows. */
  titled = false,
): string {
  const s =
    variant === "icon"
      ? size === "lg" ? "min-h-[44px] min-w-[44px]" : ""
      : variant === "round" || variant === "roundCta"
        ? ""
        : SIZE[size];
  const t =
    variant === "pill" && tone !== "danger"
      ? PILL_TONE[tone]
      : variant === "icon" && tone === "danger"
        ? ICON_TONE[tone]
        : "";
  const p = titled ? "" : DISABLED_NO_POINTER;
  return `${BASE} ${p} ${VARIANT[variant]} ${t} ${s} ${extra}`.replace(/\s+/g, " ").trim();
}

type Common = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
  busyLabel?: string;
  /** The write landed: a check and `doneLabel`, inert while it shows. */
  done?: boolean;
  doneLabel?: string;
  active?: boolean;
  /** The pill's pressed colour, or `"danger"` for the icon variant's destructive hover. */
  tone?: PillTone | IconTone;
  className?: string;
  children: ReactNode;
};

type ButtonOnlyProps = Common &
  Omit<ComponentPropsWithoutRef<"button">, "className" | "children"> & { href?: undefined; ref?: Ref<HTMLButtonElement> };
type LinkOnlyProps = Common &
  Omit<ComponentPropsWithoutRef<"a">, "className" | "children"> & {
    href: string;
    busy?: never;
    busyLabel?: never;
    done?: never;
    doneLabel?: never;
    ref?: Ref<HTMLAnchorElement>;
  };

export type ButtonProps = ButtonOnlyProps | LinkOnlyProps;

// React 19 delivers `ref` as an ordinary prop to function components — no
// `forwardRef` wrapper needed to accept and pass it on.
export default function Button(props: ButtonProps) {
  const { variant = "secondary", size = "md", busy = false, busyLabel, done = false, doneLabel = "Guardado", active, tone = "accent", className = "", children } = props;
  const cls = buttonClass(variant, size, className, tone, typeof props.title === "string" && props.title.length > 0);
  const label = done ? (
    <>
      <CheckIcon size={16} className="shrink-0 animate-pop" />
      {doneLabel}
    </>
  ) : busy && busyLabel ? busyLabel : children;

  if ("href" in props && typeof props.href === "string") {
    const { href, variant: _v, size: _s, active: _a, tone: _t, className: _c, children: _ch, ref, ...rest } =
      props as LinkOnlyProps;
    return (
      <Link href={href} className={cls} ref={ref} {...rest}>
        {label}
      </Link>
    );
  }

  const {
    variant: _v,
    size: _s,
    busy: _b,
    busyLabel: _bl,
    done: _d,
    doneLabel: _dl,
    active: _a,
    tone: _t,
    className: _c,
    children: _ch,
    ref,
    type = "button",
    disabled,
    onClick,
    ...rest
  } = props as ButtonOnlyProps;
  const working = busy && props.done !== undefined;
  const deaf = done || working;
  return (
    <button
      ref={ref}
      type={type}
      className={deaf ? `${cls} pointer-events-none${done ? "" : " opacity-50"}` : cls}
      onClick={deaf ? (e) => e.preventDefault() : onClick}
      aria-busy={busy || undefined}
      aria-disabled={deaf || undefined}
      aria-pressed={variant === "pill" ? active : undefined}
      data-active={variant === "disclosure" && active ? "true" : undefined}
      disabled={!deaf && (disabled || busy)}
      {...rest}
    >
      {label}
    </button>
  );
}
