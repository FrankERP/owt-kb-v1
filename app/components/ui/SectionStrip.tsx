"use client";

// A sliding row with the parts of a page: the one being read is marked, and a tap goes to another. The song page's
// sticky bar (`SectionNav`) and the song's sheet draw the same one. It scrolls sideways when it does not fit, and says
// so by fading its right edge.
import { useRef } from "react";
import { ChevronDownIcon } from "./icons";
import Menu, { MenuItem } from "./Menu";
import SlidingIndicator, { useActiveIntoView } from "./SlidingIndicator";
import { SCROLL_FADE_RIGHT, useScrollableRight } from "./useScrollableRight";

export interface StripSection {
  id: string;
  label: string;
}

/** What is inside one of the sections, said and opened by its own tab: a song's Verso, Coro and Puente. */
export interface StripParts {
  /** The section they are in. */
  of: string;
  list: readonly { name: string; first: string }[];
  active: number;
  onPick: (index: number) => void;
}

const LOOK = "relative min-h-[44px] font-body text-[15px] px-4 py-3 transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60";
const look = (active: boolean) =>
  `${LOOK} ${active ? "font-semibold text-accent" : "font-normal text-mono-500 dark:text-mono-400 hover:text-accent dark:hover:text-accent"}`;

/** As wide as in semibold whether it is or not: the section changes while the page scrolls, and the labels after it
    must not shift. */
function Label({ text }: { text: string }) {
  return (
    <span data-label={text} className="flex flex-col after:invisible after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-label)]">
      {text}
    </span>
  );
}

/**
 * The tab of a section with parts: it says the one being read, and once there it opens the list of them. One control,
 * not two rows: on a phone a second menu would take the first line of the words.
 */
function PartsItem({ section, active, parts, name, onPick }: {
  section: StripSection;
  active: boolean;
  parts: StripParts;
  name: string;
  onPick: (id: string) => void;
}) {
  const ref = useActiveIntoView(active);
  const here = parts.list[parts.active]?.name ?? "";
  return (
    <Menu
      label={`Partes de ${section.label}`}
      align="start"
      className="shrink-0"
      trigger={
        <button
          ref={ref}
          type="button"
          aria-current={active ? "location" : undefined}
          aria-label={`${section.label}, ${here}`}
          className={look(active)}
          // From another section the first tap goes there; the list is for whoever is already reading it.
          onClick={(e) => { if (!active) { e.preventDefault(); onPick(section.id); } }}
        >
          <span className="flex items-center gap-2.5">
            <Label text={section.label} />
            <span aria-hidden className="h-4 w-px bg-ink/20" />
            {/* Every name in the same place: as wide as the longest, so the tabs after it stay still. A heading is free
                text, so a long one is cut before it pushes the arrow off a phone, more so once the bar carries the
                practice controls too. */}
            <span className="grid max-w-[min(9.5rem,26vw)] text-left">
              {parts.list.map((part, i) => (
                <span key={i} className={`col-start-1 row-start-1 truncate font-semibold transition-opacity duration-fast ${i === parts.active ? "" : "invisible opacity-0"} ${active ? "text-ink" : ""}`}>
                  {part.name}
                </span>
              ))}
            </span>
            <ChevronDownIcon size={12} />
          </span>
          {active && <SlidingIndicator id={name} variant="underline" />}
        </button>
      }
    >
      {parts.list.map((part, i) => (
        <MenuItem key={i} selected={i === parts.active} onSelect={() => parts.onPick(i)}>
          {/* One line each: two filled the panel at exactly five parts, and nothing said that a sixth was below. */}
          <span className="flex min-w-0 max-w-[min(17rem,calc(100vw-5rem))] items-baseline gap-3">
            <span className={`max-w-[9.5rem] shrink-0 truncate font-semibold ${i === parts.active ? "text-accent" : "text-ink"}`}>{part.name}</span>
            {part.first && <span className="truncate text-[13px] text-ink-muted">{part.first}</span>}
          </span>
        </MenuItem>
      ))}
    </Menu>
  );
}

function Item({ section, active, links, name, onPick }: {
  section: StripSection;
  active: boolean;
  links: boolean;
  name: string;
  onPick: (id: string) => void;
}) {
  const ref = useActiveIntoView(active);
  const inside = (
    <>
      <Label text={section.label} />
      {active && <SlidingIndicator id={name} variant="underline" />}
    </>
  );
  const current = active ? ("location" as const) : undefined;
  return links ? (
    <a ref={ref} href={`#${section.id}`} aria-current={current} className={look(active)} onClick={() => onPick(section.id)}>{inside}</a>
  ) : (
    <button ref={ref} type="button" aria-current={current} className={look(active)} onClick={() => onPick(section.id)}>{inside}</button>
  );
}

export default function SectionStrip({ sections, active, onPick, name, links = false, parts, className = "" }: {
  sections: readonly StripSection[];
  active: string;
  onPick: (id: string) => void;
  /** One mark per strip on screen: the page's stays put while the sheet's slides over it. */
  name: string;
  /** The parts have an address (`#letra`): a page's, never a sheet's. */
  links?: boolean;
  parts?: StripParts;
  className?: string;
}) {
  // MEASURED, not assumed: a desktop strip that fits would otherwise dim its last tab for nothing. A MASK on the
  // strip, since a painted overlay cannot work over `.brand-atmosphere` (see the hook's module).
  const stripRef = useRef<HTMLDivElement>(null);
  const moreRight = useScrollableRight(stripRef, sections.length);
  return (
    <div
      ref={stripRef}
      data-section-nav-fade={moreRight ? "" : undefined}
      className={`flex gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] ${moreRight ? SCROLL_FADE_RIGHT : ""} ${className}`}
    >
      {sections.map((s) =>
        parts?.of === s.id ? (
          <PartsItem key={s.id} section={s} active={active === s.id} parts={parts} name={name} onPick={onPick} />
        ) : (
          <Item key={s.id} section={s} active={active === s.id} links={links} name={name} onPick={onPick} />
        ),
      )}
    </div>
  );
}
