"use client";

// The song hero's pill row — key, tempo, compás — plus the transposer drawer it
// discloses. The row itself is unchanged from the static version; what is new is
// that two of the three pills are controls when the song supports them.
//
// The key is a DIAL only when the drawer has something to move: a ChordPro
// chart (`transposable`) or rehearsal mixes in more than one key (`mixTones`),
// plus a key worth transposing from. On a song with a plain-text chart, one
// key of mixes and no key there is nothing to move, so the key stays the static
// badge it has always been rather than a button that does nothing.
//
// The drawer is the ONE 12-key picker (R4 ruling 2): the ± pair inside
// `ChordChart` steps the same provider value, so the readout above and the chart
// below can never disagree.

import { useId, useState } from "react";
import { revealProps } from "@/app/utils/reveal";
import Collapse from "../ui/Collapse";
import SegmentedControl from "../ui/SegmentedControl";
import { isMinorKey, keyRootAt, rootIndex, semitonesBetween } from "@/app/utils/transpose";
import KeyDial from "./KeyDial";
import TempoPill from "./TempoPill";
import { useTransposeOptional } from "./TransposeProvider";
import { formatKey } from "@/app/utils/formatKey";

// The two pills that are never controls: 48 px, a hairline ring, body text —
// the dial and the tempo pill share the height so the row is flush (ADR-0070:
// the pills stop shouting in 11 px small caps; the title above them is the
// loud thing).
const STATIC_PILL =
  "inline-flex min-h-[48px] items-center rounded-full border border-ink/[0.18] px-4 font-body text-base font-semibold text-ink";

export default function SongHeroPills({
  keyLabel,
  originalKey = null,
  bpm,
  bpmText,
  timeSig,
  transposable,
  mixTones = [],
  revealIndex,
  trailing,
}: {
  keyLabel: string | null;
  /** The key to say beside the sounding one while the two differ, the sheet's own wording («orig. A»): the
   * song's own when it was opened in a service's, else the one its chart is written in. */
  originalKey?: string | null;
  bpm: number | null;
  /** A stored BPM that is not a usable number ("~120", "variable"): shown, never tapped. */
  bpmText?: string | null;
  timeSig: string | null;
  /** true only when the song carries a ChordPro chart — otherwise the key is a static badge. */
  transposable: boolean;
  /** Keys the song has rehearsal mixes in (`mixTones`). More than one arms the
   * dial even over a plain-text chart: the drawer then picks which mixes the
   * `RehearsalPlayer` shows, and those keys carry a mark. */
  mixTones?: string[];
  /** Route-reveal stagger index for this row (spec §2.1) — the hero page passes it since
   * `revealProps` is neutral and legal to call from a client module too, but the wrapper it
   * spreads onto is this component's own root. */
  revealIndex?: number;
  /** What stands at the end of the row: play. */
  trailing?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Per INSTANCE, not a module constant: the gallery fixture and any future page
  // that shows two songs at once would otherwise point two dials at one id.
  const drawerId = useId();
  const shared = useTransposeOptional();

  const nativeKey = shared?.nativeKey ?? keyLabel;
  // A key the maths cannot parse ("—", "Modal") transposes to nonsense, so it
  // stays a badge too.
  const canTranspose = Boolean((transposable || mixTones.length > 1) && shared && nativeKey && rootIndex(nativeKey) >= 0);
  const soundingKey = shared?.soundingKey ?? keyLabel;
  const original = originalKey && soundingKey && rootIndex(originalKey) !== rootIndex(soundingKey) ? originalKey : null;
  const mixRoots = new Set(mixTones.map(rootIndex));
  // The ROOT of the sounding key, which is what the 12 pills are: `soundingKey`
  // carries the quality too ("Gm"), and a minor song would then match no option
  // and show no checked pill.
  const minor = nativeKey ? isMinorKey(nativeKey) : false;
  const soundingRoot =
    canTranspose && nativeKey ? keyRootAt(rootIndex(nativeKey) + (shared?.semitones ?? 0), minor) : null;

  return (
    <>
      {/* Play keeps the trailing edge of a phone's row and the pills wrap beside it: a second row of them used
          to take it along. A wide screen has them all in one line, and play right after. */}
      <div {...(revealIndex !== undefined ? revealProps(revealIndex) : {})} className="flex items-start justify-between gap-2.5 md:justify-start">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {keyLabel &&
            (canTranspose ? (
              <KeyDial
                open={open}
                onToggle={() => setOpen((v) => !v)}
                controls={drawerId}
                keyLabel={keyLabel}
                originalKey={original}
              />
            ) : (
              <span className="inline-flex min-h-[48px] items-center gap-2 rounded-full border border-ink/[0.28] px-[18px] font-display text-2xl font-semibold text-key-fg">
                {/* The sounding key, not the label: a service's key moves the seat even where nothing
                    here can be transposed by hand. */}
                {formatKey(soundingKey)}
                {original && <span className="font-body text-[13px] font-normal text-ink-dim">orig. {formatKey(original)}</span>}
              </span>
            ))}
          {bpm ? (
            <TempoPill bpm={bpm} timeSig={timeSig} />
          ) : bpmText ? (
            <span className={STATIC_PILL}>{bpmText} BPM</span>
          ) : null}
          {timeSig && !bpm && <span className={STATIC_PILL}>{timeSig}</span>}
        </div>
        {trailing && <div className="shrink-0">{trailing}</div>}
      </div>

      {canTranspose && (
        // The gap rides on the Collapse itself — a closed one is a zero-height
        // child and a `space-y-*` parent would reserve its gap forever.
        <Collapse open={open} id={drawerId} className="pt-4">
          <SegmentedControl
            size="sm"
            label="Transponer a"
            value={soundingRoot}
            onChange={(k) => shared?.setSemitones(semitonesBetween(nativeKey!, k))}
            // Each pitch by the name that key goes by, so the pill pressed and the key read out above are
            // one word: D♭ for a major song, C♯ for a minor one (ADR-0101).
            options={Array.from({ length: 12 }, (_, i) => keyRootAt(i, minor)).map((n) => ({
              value: n,
              // `normal-case` on the label, as a guard: `SegmentedControl` is
              // sentence case since 2026-10-27, but an uppercased option turns a
              // flat into "EB", which is not a note, so the label pins its own
              // case (`keyDial.test.tsx`). The accessible name is `ariaLabel`, so
              // wrapping the visible text costs nothing.
              label: <span className="normal-case">{formatKey(n)}</span>,
              // "There is a mix in this key": the control draws the dot at the
              // pill's bottom edge (`mark`) — placed from inside the label it sat
              // on the glyph.
              mark: mixRoots.has(rootIndex(n)),
              // Enharmonic, not textual: a song written in Db is in C#, and the
              // hint belongs on the pill that sounds the same, not the one spelled
              // the same.
              ariaLabel: [
                nativeKey && rootIndex(n) === rootIndex(nativeKey) ? `${formatKey(n)} (original)` : formatKey(n),
                mixRoots.has(rootIndex(n)) ? "con mix de ensayo" : null,
              ].filter(Boolean).join(", "),
            }))}
            className="justify-center"
          />
        </Collapse>
      )}
    </>
  );
}
