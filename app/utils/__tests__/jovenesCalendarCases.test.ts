// The shared case file the iPhone's ports are held to (ADR-0091 J1, spec D10 + A5): the web's own Calendario
// rules (`jovenesMeetingList.ts`, `jovenesCalendarModel.ts`), the countdown words (`daysUntil.ts`) and JS
// `trim()`, run over fixed inputs and written to `native/contract/jovenes-calendar-cases.json`, which an XCTest
// asserts against the Swift copies. Regenerate after a deliberate change with
// `UPDATE_JOVENES_CONTRACT=1 npx vitest run app/utils/__tests__/jovenesCalendarCases.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { daysUntil, formatCountdown } from "@/app/utils/daysUntil";
import { audienceBadges } from "@/app/utils/jovenesGroupStyle";
import { calendarMonthTitle, calendarMonths, dayMarks, monthCells, monthLegend } from "@/app/utils/jovenesCalendarModel";
import { applyFilter, filterOptions, listRows, type ListedMeeting } from "@/app/utils/jovenesMeetingList";
import type { MinistryEventView } from "@/app/utils/ministryEventReads";

const FIXTURE = path.resolve(__dirname, "../../../native/contract/jovenes-calendar-cases.json");
const TODAY = "2026-12-10";

type Audience = MinistryEventView["audience"];
const g = (...groups: string[]): Audience => ({ kind: "groups", groups });
const ALL: Audience = { kind: "ministry" };

const MEETINGS: ListedMeeting[] = [
  { id: "a", date: "2026-12-12", audience: ALL, mine: true },
  { id: "b", date: "2026-12-12", audience: g("otro-nivel"), mine: false },
  { id: "c", date: "2026-12-15", audience: g("otro-nivel", "invencibles"), mine: false },
  { id: "d", date: "2026-12-19", audience: ALL, mine: false },
  { id: "e", date: "2027-01-09", audience: g("guerreras"), mine: true },
  { id: "f", date: "2027-02-06", audience: g("retired-group"), mine: false },
];

/** A meeting as the phone holds it: its badge keys instead of the raw audience. */
const asPhone = (m: ListedMeeting) => ({ id: m.id, date: m.date, keys: audienceBadges(m.audience).map((b) => b.key), labels: audienceBadges(m.audience).map((b) => b.label), mine: m.mine });

function build() {
  const filters = filterOptions(MEETINGS).map((o) => ({ value: o.value, label: o.label, count: o.count }));
  const kept = Object.fromEntries(
    ["all", "mine", "ministry", "otro-nivel", "invencibles", "guerreras", "unknown-filter"].map((f) => [f, applyFilter(MEETINGS, f).map((m) => m.id)]),
  );
  const rows = listRows(MEETINGS).map((r) => (r.kind === "label" ? { label: r.title, count: r.count } : { meeting: r.meeting.id }));
  const months = calendarMonths(MEETINGS, TODAY);
  const cells = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-06"].map((m) => {
    const c = monthCells(m);
    return { month: m, offset: c.findIndex((x) => x !== null), days: c.filter((x) => x !== null).length, title: calendarMonthTitle(m) };
  });
  const marks = [...dayMarks(MEETINGS)].map(([date, mk]) => ({ date, count: mk.count, dots: mk.dots.map((d) => d.key), labels: mk.labels, mine: mk.mine }));
  const legend = ["2026-12", "2027-01", "2027-02"].map((m) => ({ month: m, keys: monthLegend(MEETINGS, m).map((l) => l.key) }));
  const now = new Date("2026-12-10T18:00:00Z");
  const countdown = ["2026-12-10", "2026-12-11", "2026-12-12", "2027-01-09", "2026-12-09", "2026-12-05", "2026-11-19"].map((date) => ({
    today: TODAY,
    date,
    words: formatCountdown(daysUntil(date, now)),
  }));
  const trims = ["  Hola  ", "\n\tHola\n", "﻿Hola", "Hola\u0085", " Hola ", "Ñandú 🎸 "].map((text) => ({ text, trimmed: text.trim(), utf16: text.trim().length }));
  return {
    _comment:
      "J1 spec D10/A5. The web's Calendario rules over fixed inputs, for the iPhone's Swift ports. Built by app/utils/__tests__/jovenesCalendarCases.test.ts. Regenerate with UPDATE_JOVENES_CONTRACT=1.",
    today: TODAY,
    meetings: MEETINGS.map(asPhone),
    filters,
    kept,
    rows,
    months,
    cells,
    marks,
    legend,
    countdown,
    trims,
  };
}

describe("the shared case file", () => {
  it("matches native/contract/jovenes-calendar-cases.json", () => {
    const built = `${JSON.stringify(build(), null, 2)}\n`;
    if (process.env.UPDATE_JOVENES_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
  });
});
