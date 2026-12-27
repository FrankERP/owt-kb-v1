"use client";

// «Roles del mes» on a phone (Frank 2026-12-26: «quiero ver los integrantes de voces de cada servicio y
// poder ver al menos un mes completo de forma sencilla»). `ServicesOverview` puts dates across and seats
// down, which on a computer shows a month at once and on a phone shows three dates and a sideways scroll.
// Here the same model is turned: one row per service, Lead | BGV | Coro across, so a month is read down
// without moving sideways. The native apps draw the same sheet (`MonthRolesViews.swift`, `MonthRoles.kt`).
//
// It only reads. A row is a button because it leads to that service's card on the board behind.

import { useState } from "react";
import SegmentedControl from "@/app/components/ui/SegmentedControl";
import { CARD_RAIL, CARD_STYLE } from "./serviceCardModel";
import type { OverviewColumn, ServicesOverviewModel } from "./servicesOverviewModel";

type Group = "voces" | "banda";

const GROUPS = [
  { value: "voces", label: "Voces" },
  { value: "banda", label: "Banda y cabina" },
] as const;

const VOICES = [
  { id: "lead", label: "Lead" },
  { id: "bgv", label: "BGV" },
  { id: "coro", label: "Coro" },
] as const;

const TRACK = { voces: "grid-cols-[3rem_repeat(3,minmax(0,1fr))]", banda: "grid-cols-[3rem_minmax(0,1fr)]" } as const;

function monthTitle(ym: string): string {
  const text = new Date(`${ym}-01T12:00:00`).toLocaleDateString("es-MX", { month: "long", year: "numeric" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export default function ServicesRolesSheet({
  model,
  onOpen,
}: {
  model: ServicesOverviewModel;
  /** Leaves this view for the service's card. */
  onOpen: (serviceId: string) => void;
}) {
  const [group, setGroup] = useState<Group>("voces");
  return (
    <div className="space-y-4">
      <SegmentedControl label="Qué se ve" value={group} onChange={setGroup} options={GROUPS} size="sm" />
      {model.months.map(({ month }) => (
        <section key={month} aria-label={`Roles de ${monthTitle(month)}`}>
          <h3 data-roles-month={month} className="font-display text-xl text-ink">{monthTitle(month)}</h3>
          {group === "voces" && (
            <div aria-hidden className={`mt-1 grid gap-x-2 pl-2 pr-1 ${TRACK.voces}`}>
              <span />
              {VOICES.map((v) => (
                <span key={v.id} className="font-label text-[11px] uppercase tracking-widest text-ink-dim">{v.label}</span>
              ))}
            </div>
          )}
          <ul className="mt-1 divide-y divide-ink/[0.08] border-y border-ink/[0.08]">
            {model.columns.filter((c) => c.date.startsWith(month)).map((column) => (
              <li key={column.id}>
                <ServiceRow column={column} model={model} group={group} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ServiceRow({
  column,
  model,
  group,
  onOpen,
}: {
  column: OverviewColumn;
  model: ServicesOverviewModel;
  group: Group;
  onOpen: (serviceId: string) => void;
}) {
  const date = new Date(`${column.date}T12:00:00`);
  const title = [column.serviceName, column.time].filter(Boolean).join(" · ");
  const seats = model.rows
    .filter((row) => row.category !== "voz")
    .map((row) => ({ row, names: model.names(column.id, row.id) ?? [] }))
    .filter((seat) => seat.names.length > 0);
  return (
    <button
      type="button"
      data-roles-service={column.id}
      onClick={() => onOpen(column.id)}
      className={`relative grid w-full items-start gap-x-2 py-2 pl-2 pr-1 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${TRACK[group]}`}
    >
      <span aria-hidden className={`absolute inset-y-2 left-0 w-[3px] rounded-full ${CARD_RAIL[column.type]}`} />
      <span className="flex flex-col items-center leading-none">
        <span className="font-label text-[11px] uppercase tracking-widest text-ink-dim">
          {date.toLocaleDateString("es-MX", { weekday: "short" }).replace(".", "")}
        </span>
        <span className="mt-1 font-display text-2xl leading-none text-ink">{date.getDate()}</span>
        {column.draft && (
          <span data-roles-draft="" className="mt-1 font-body text-[11px] text-warning-strong">Borrador</span>
        )}
      </span>
      <span className={`min-w-0 ${group === "voces" ? "col-span-3 grid grid-cols-3 gap-x-2" : ""}`}>
        {title && <span className={`col-span-3 block pb-1 font-body text-xs font-semibold text-ink-muted ${CARD_STYLE.longText}`}>{title}</span>}
        {group === "voces"
          ? VOICES.map((voice) => <Names key={voice.id} label={voice.label} names={model.names(column.id, voice.id)} strong={voice.id === "lead"} />)
          : seats.length > 0
            ? seats.map(({ row, names }) => (
                <span key={row.id} className={`mr-3 inline-block font-body text-sm text-ink-muted ${CARD_STYLE.longText}`}>
                  <span className="text-ink-dim">{row.label}</span> {names.join(", ")}
                </span>
              ))
            : <span className="font-body text-sm text-ink-dim">Sin asignar</span>}
      </span>
    </button>
  );
}

/** One seat's names, one under another; `null` = this kind of service has no such seat. */
function Names({ label, names, strong }: { label: string; names: string[] | null; strong: boolean }) {
  return (
    <span className={`min-w-0 font-body text-sm leading-snug ${CARD_STYLE.longText} ${strong ? "font-semibold text-ink" : "text-ink-muted"}`}>
      <span className="sr-only">{label}: </span>
      {names === null ? (
        <span className="text-ink-dim">
          <span aria-hidden>—</span>
          <span className="sr-only">no lleva</span>
        </span>
      ) : names.length === 0 ? (
        <span className="font-normal text-ink-dim">Sin asignar</span>
      ) : (
        names.map((name, i) => (
          <span key={`${name}-${i}`} className="block">
            {name}
            {i < names.length - 1 && <span className="sr-only">,</span>}
          </span>
        ))
      )}
    </span>
  );
}
