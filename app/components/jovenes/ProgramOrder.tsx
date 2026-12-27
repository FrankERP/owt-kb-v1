"use client";

// «Orden del programa» — every step of a meeting in one short list, moved by its grip or with ↑ ↓ (ADR-0104).
//
// Its own list, apart from the forms below it, because Alabanza and Plática have no form there and the forms are
// tall: seven steps fit here at once, so a step is moved while seeing where it lands. Presentational: the editor
// holds the order.
import { useState } from "react";
import Button from "@/app/components/ui/Button";
import { ChevronDownIcon, ChevronUpIcon } from "@/app/components/ui/icons";
import { useReorder } from "@/app/components/ui/useReorder";
import type { ProgramStep } from "@/app/utils/jovenesPlannerModel";

function GripIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
      <circle cx="4" cy="2.5" r="1" /><circle cx="8" cy="2.5" r="1" />
      <circle cx="4" cy="6" r="1" /><circle cx="8" cy="6" r="1" />
      <circle cx="4" cy="9.5" r="1" /><circle cx="8" cy="9.5" r="1" />
    </svg>
  );
}

/** What a free line with no name yet is called here. */
export const UNNAMED_STEP = "Sin nombre";

const END = "aria-disabled:pointer-events-none aria-disabled:opacity-50";

export default function ProgramOrder({
  steps,
  onMove,
  disabled = false,
}: {
  steps: readonly ProgramStep[];
  onMove: (from: number, to: number) => void;
  disabled?: boolean;
}) {
  // Where the last ↑ ↓ or drag left a step: a screen reader hears it, since only the rows around it changed.
  const [said, setSaid] = useState("");
  const move = (from: number, to: number) => {
    if (disabled || from === to || !steps[from] || !steps[to]) return;
    onMove(from, to);
    setSaid(`${steps[from].label.trim() || UNNAMED_STEP}: lugar ${to + 1} de ${steps.length}`);
  };
  const { list, handle } = useReorder(move);
  return (
    <>
      <div ref={list} role="list" className="!mt-3 border-y border-ink/[0.10]">
        {steps.map((step, i) => {
          const name = step.label.trim() || UNNAMED_STEP;
          return (
            <div
              key={step.ref}
              role="listitem"
              data-reorder-row=""
              className="flex min-h-11 select-none items-center gap-2 border-b border-ink/[0.10] last:border-b-0 data-[reorder-held]:rounded-lg data-[reorder-held]:bg-surface-raised data-[reorder-held]:shadow-xl"
            >
              <div
                {...(disabled ? {} : handle(i))}
                aria-hidden="true"
                className="-ml-2 flex h-11 w-9 shrink-0 cursor-grab items-center justify-center text-ink-dim active:cursor-grabbing"
              >
                <GripIcon />
              </div>
              <span className="w-5 shrink-0 text-center font-label text-[12px] tabular-nums text-ink-muted">{i + 1}</span>
              <span className={`min-w-0 flex-1 truncate font-body text-[16px] ${step.label.trim() ? "text-ink" : "italic text-ink-muted"}`}>{name}</span>
              {/* `aria-disabled` at the ends, never `disabled`: a disabled button drops the focus the moment the row
                  it just moved gets there. `move` refuses a step past either end. */}
              <div className="-mr-2 flex shrink-0">
                <Button variant="icon" size="lg" className={END} onClick={() => move(i, i - 1)} disabled={disabled} aria-disabled={i === 0 || undefined} aria-label={`Subir ${name}`}>
                  <ChevronUpIcon size={16} />
                </Button>
                <Button variant="icon" size="lg" className={END} onClick={() => move(i, i + 1)} disabled={disabled} aria-disabled={i === steps.length - 1 || undefined} aria-label={`Bajar ${name}`}>
                  <ChevronDownIcon size={16} />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      <p role="status" className="sr-only">{said}</p>
    </>
  );
}
