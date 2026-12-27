"use client";

// The «Instrumento» rule form of Generar mes → Reglas (ADR-0103): one instrument, one weekend day,
// how many people Auto seats there, and each player as Normal / Primero / Nunca.
//
// One row per person with three states, not two checkbox lists: «primero» and «nunca» exclude each
// other, and with one control per person the contradiction the parser refuses cannot be built here.

import { useId, useState } from "react";

import SegmentedControl from "@/app/components/ui/SegmentedControl";
import Select from "@/app/components/ui/Select";
import { personNameOptions } from "@/app/utils/memberRuleNames";
import { INSTRUMENT_SEATS_MAX, INSTRUMENT_SEATS_MIN, instrumentRuleWarnings, isEmptyInstrumentRule } from "./instrumentRules";
import type { InstrumentRule, InstrumentRuleDay } from "./plannerModel";
import { instrumentSubject } from "./ruleCopy";
import { DEFAULT_INSTRUMENT_SEATS, occupantDeclaresInstrument } from "./seatModel";

type Player = { _id: string; member_name: string; alias?: string; memberType?: string[]; instruments?: string[] };
type Mark = "normal" | "first" | "never";

const LABEL = "font-label text-[10px] uppercase tracking-widest text-mono-500 mb-1";
const SEAT_OPTIONS = Array.from({ length: INSTRUMENT_SEATS_MAX - INSTRUMENT_SEATS_MIN + 1 }, (_, i) => INSTRUMENT_SEATS_MIN + i);

export function InstrumentRuleForm({ members, siblings, newId, onAdd, onCancel, initialValues }: {
  members: Player[];
  /** Every OTHER instrument rule on screen: one card per instrument and day. */
  siblings: InstrumentRule[];
  newId: () => string;
  onAdd: (r: InstrumentRule) => void;
  onCancel: () => void;
  initialValues?: InstrumentRule;
}) {
  const [instrument, setInstrument] = useState(initialValues?.instrument ?? DEFAULT_INSTRUMENT_SEATS[0]);
  const [day, setDay] = useState<InstrumentRuleDay>(initialValues?.day ?? "Sat");
  const [seats, setSeats] = useState(initialValues?.seats ?? INSTRUMENT_SEATS_MIN);
  const [marks, setMarks] = useState<Record<string, Mark>>(() => ({
    ...Object.fromEntries((initialValues?.first ?? []).map((n) => [n, "first" as const])),
    ...Object.fromEntries((initialValues?.never ?? []).map((n) => [n, "never" as const])),
  }));
  const dayLabelId = useId();

  // Who declares the instrument, plus whoever the rule already names for it: a person who stopped
  // declaring it stays visible, so their mark can be taken off here.
  const onItsInstrument = initialValues?.instrument === instrument;
  const kept = onItsInstrument ? [...(initialValues?.first ?? []), ...(initialValues?.never ?? [])] : [];
  // Marks are kept in the order they were given: `first` is also the order of the seats (EG 1, EG 2).
  const setMark = (name: string, mark: Mark) =>
    setMarks(({ [name]: _before, ...rest }) => {
      void _before;
      return { ...rest, [name]: mark };
    });
  const names = personNameOptions(members.filter((m) => occupantDeclaresInstrument(m, instrument)), kept);

  const draft: InstrumentRule = {
    id: initialValues?.id ?? "",
    instrument,
    day,
    seats,
    first: Object.keys(marks).filter((n) => marks[n] === "first" && names.includes(n)),
    never: names.filter((n) => marks[n] === "never"),
  };
  const taken = siblings.some((r) => r.instrument === instrument && r.day === day);
  const empty = isEmptyInstrumentRule(draft);
  const canAdd = !taken && !empty;
  const warnings = empty ? [] : instrumentRuleWarnings(draft, members);

  return (
    <div className="rounded-lg border border-accent/20 bg-accent/5 p-3 space-y-3" data-instrument-rule-form="">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <p className={LABEL}>Instrumento</p>
          <Select size="sm" aria-label="Instrumento" className="w-28" value={instrument} onChange={(e) => setInstrument(e.target.value)}>
            {DEFAULT_INSTRUMENT_SEATS.map((i) => <option key={i} value={i}>{i}</option>)}
          </Select>
        </div>
        <div>
          <p id={dayLabelId} className={LABEL}>Día</p>
          <SegmentedControl
            labelledBy={dayLabelId}
            size="sm"
            value={day}
            onChange={setDay}
            options={[{ value: "Sat", label: "Sábado" }, { value: "Sun", label: "Domingo" }]}
          />
        </div>
        <div>
          <p className={LABEL}>Cuántas personas</p>
          <Select size="sm" aria-label="Cuántas personas" className="w-20" value={seats} onChange={(e) => setSeats(Number(e.target.value))}>
            {SEAT_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </div>
      </div>

      <div>
        <p className={LABEL}>Quién toca</p>
        {names.length === 0 && (
          <p className="font-body text-sm text-ink-dim">Nadie tiene {instrument} en sus instrumentos. Se cambia en Personas.</p>
        )}
        <div className="divide-y divide-ink/[0.08]">
          {names.map((n) => (
            <div key={n} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
              <span className="font-body text-[15px] text-ink">{n}</span>
              <SegmentedControl<Mark>
                label={`${n} en ${instrumentSubject(draft)}`}
                size="sm"
                value={marks[n] ?? "normal"}
                onChange={(v) => setMark(n, v)}
                options={[
                  { value: "normal", label: "Normal" },
                  { value: "first", label: "Primero" },
                  { value: "never", label: "Nunca" },
                ]}
              />
            </div>
          ))}
        </div>
        <p className="font-body text-[11px] text-mono-500 mt-1">
          «Primero»: Auto le pone antes que a los demás, aunque ya haya tocado más ese mes. Si caben dos,
          quien marques antes queda arriba. «Nunca»: ni Auto ni a mano,
          salvo que lo fuerces. Si alguien no puede ese día, entra otra persona; si no hay nadie, el lugar queda vacío
          y marcado.
        </p>
      </div>

      {taken && (
        <p className="font-body text-sm text-negative-fg">Ya hay una regla para {instrumentSubject(draft)}. Edita esa.</p>
      )}
      {warnings.map((w) => (
        <p key={w} className="font-body text-sm text-warning-strong">{w}</p>
      ))}

      <div className="flex gap-2 pt-1">
        <button type="button" onClick={onCancel} className="flex-1 py-1 rounded font-body font-semibold leading-tight text-xs border border-accent/20 text-mono-500 hover:text-accent hover:border-accent transition-colors">
          Cancelar
        </button>
        <button
          type="button"
          disabled={!canAdd}
          onClick={() => onAdd({ ...draft, id: initialValues?.id ?? newId() })}
          className="flex-1 py-1 rounded font-body font-semibold leading-tight text-xs bg-accent/20 hover:bg-accent/30 text-accent transition-colors disabled:opacity-50"
        >
          {initialValues ? "Guardar cambios" : "Agregar instrumento"}
        </button>
      </div>
    </div>
  );
}
