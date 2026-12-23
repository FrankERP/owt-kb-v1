"use client";

// «A−» / «A+»: the size a song is read at, on this device. Two buttons and no number: the lyrics
// under them are the readout. Each end of the scale disables its button.
import Button from "@/app/components/ui/Button";
import { saveSongText, stepSongText } from "@/app/utils/songReading";
import { useSongText } from "@/app/utils/useSongReading";

const STEPS = [
  { by: -1, sign: "−", label: "Letra más chica", glyph: "text-sm" },
  { by: 1, sign: "+", label: "Letra más grande", glyph: "text-lg" },
] as const;

export default function SongTextSize() {
  const size = useSongText();
  return (
    <div role="group" aria-label="Tamaño de la letra" className="flex items-center gap-1">
      {STEPS.map(({ by, sign, label, glyph }) => {
        const next = stepSongText(size, by);
        return (
          <Button
            key={by}
            variant="icon"
            size="lg"
            aria-label={label}
            title={label}
            disabled={next === null}
            onClick={() => next !== null && saveSongText(next)}
          >
            <span aria-hidden className={`font-body font-semibold leading-none ${glyph}`}>A{sign}</span>
          </Button>
        );
      })}
    </div>
  );
}
