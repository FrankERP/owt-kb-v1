// What is drawn over a seek control: the time under the finger while it drags, and the part being
// repeated. Neutral and presentational; the control it covers is `relative`.
import { formatClock } from "@/app/utils/formatClock";

const pct = (n: number) => `${Math.round(Math.min(1, Math.max(0, n)) * 1000) / 10}%`;

export default function ScrubMarks({
  scrub,
  duration,
  loop,
}: {
  scrub: number | null;
  duration: number;
  /** Seconds. `b` is null while only the start is marked. */
  loop?: { a: number; b: number | null } | null;
}) {
  if (duration <= 0) return null;
  return (
    <>
      {loop && (
        <span
          aria-hidden
          data-loop=""
          className="pointer-events-none absolute inset-y-0 rounded border-x-2 border-accent bg-accent/10"
          style={{ left: pct(loop.a / duration), width: pct(((loop.b ?? loop.a) - loop.a) / duration) }}
        />
      )}
      {scrub !== null && (
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-full z-10 -translate-x-1/2 rounded-md bg-surface-raised px-2 py-1 font-body text-xs font-semibold tabular-nums text-ink shadow-lg"
          style={{ left: pct(scrub) }}
        >
          {formatClock(scrub * duration)}
        </span>
      )}
    </>
  );
}
