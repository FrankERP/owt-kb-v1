"use client";

// A ChordPro chart, drawn: every chord over the words it falls on. The one renderer behind the song
// page, the sheet and Atril, so the three can never draw the same chart two ways.
//
// When the key changes only the CHORDS move, each with a short step in the direction of the change
// (up for a higher key), and the words stay where the eye left them. The whole chart used to fade in
// again on every half tone, which reads as «another song». The key on the chord's span is what replays
// the CSS animation; `motion` is not needed for it, and a hundred `NumberRoll`s would be.
//
// Only what is a chord wears the chords' colour and moves («[Coro]» and «[x2]» are the author's words in a
// bracket: `isChordBracket`).
//
// `data-line` on every line is what Atril pages by: a page always starts on a whole line. `data-part` on a
// heading is where the song's menu jumps to (`useSongParts`).

import { formatChord } from "@/app/utils/formatKey";
import { dimRepeatMarkers, LYRIC_EYEBROW } from "@/app/utils/lyricMarkers";
import { SONG_CHART_TEXT } from "@/app/utils/songReading";
import { BRACKET_RE, isChordBracket, transposeBracket } from "@/app/utils/transpose";

interface Segment {
  chord?: string;
  lyric: string;
}

function parseLine(line: string): Segment[] {
  if (!line.includes("[")) return [{ lyric: line }];

  const segments: Segment[] = [];
  let rest = line;

  const firstBracket = rest.indexOf("[");
  if (firstBracket > 0) {
    segments.push({ lyric: rest.slice(0, firstBracket) });
    rest = rest.slice(firstBracket);
  }

  const re = /\[([^\]]+)\]([^[]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest)) !== null) {
    segments.push({ chord: m[1], lyric: m[2] });
  }

  return segments;
}

function stripChords(line: string): string {
  return line.replace(/\[[^\]]+\]/g, "");
}

/** Which way the last key change went: +1 up, -1 down, 0 none yet (a chart does not animate in). */
export type ChordStep = 1 | -1 | 0;

const STEP_CLASS: Record<ChordStep, string> = {
  1: "animate-chord-up",
  [-1]: "animate-chord-down",
  0: "",
};

export default function ChartLines({
  content,
  semitones,
  soundingKey,
  showChords,
  step = 0,
}: {
  content: string;
  semitones: number;
  /** The key it is heard in, which names every moved chord (ADR-0101). */
  soundingKey: string;
  showChords: boolean;
  step?: ChordStep;
}) {
  return content.split("\n").map((line, li) => {
    // Section header: # Estribillo
    if (line.startsWith("# ")) {
      return (
        <p key={li} data-line="heading" data-part="" className={`${LYRIC_EYEBROW} mt-5 mb-1 first:mt-0`}>
          {line.slice(2)}
        </p>
      );
    }

    // Blank line → spacer
    if (!line.trim()) return <div key={li} className="h-1" />;

    const lineHasChords = BRACKET_RE.test(line);

    // Plain text line, or chords hidden
    if (!showChords || !lineHasChords) {
      const text = lineHasChords ? stripChords(line) : line;
      if (!text.trim()) return null;
      return (
        <p key={li} data-line="" className={`font-body leading-snug ${SONG_CHART_TEXT}`}>
          {dimRepeatMarkers(text)}
        </p>
      );
    }

    const segments = parseLine(line);
    const allLyricsEmpty = segments.every((s) => !s.lyric.trim());
    return (
      <div key={li} data-line="" className={`flex flex-wrap leading-none ${allLyricsEmpty ? "mb-0" : "mb-1"}`}>
        {segments.map((seg, si) => {
          const moves = seg.chord !== undefined && isChordBracket(seg.chord);
          const chord = seg.chord === undefined ? " " : moves ? formatChord(transposeBracket(seg.chord, semitones, soundingKey)) : seg.chord;
          return (
            <span key={si} className="inline-block align-top">
              <span data-chord className={`block pr-1.5 font-body font-semibold ${moves ? "text-chord-fg" : "text-ink-muted"} leading-tight whitespace-nowrap ${SONG_CHART_TEXT}`}>
                <span key={chord} className={`inline-block ${moves ? STEP_CLASS[step] : ""}`}>{chord}</span>
              </span>
              {seg.lyric.trim() !== "" && (
                <span className={`block font-body leading-snug whitespace-pre ${SONG_CHART_TEXT}`}>{seg.lyric}</span>
              )}
            </span>
          );
        })}
      </div>
    );
  });
}
