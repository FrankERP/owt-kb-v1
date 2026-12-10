// The «Clases del grupo» rules the native planner runs ON THE PHONE (J2b spec D4d, D7, A8, A12): the web's own
// `classProblem`, `bookProblem`, `bookRows` (the «Nuevo libro» list shown before «Crear») and `swapCandidates`, run
// over fixed cases into `native/contract/jovenes-classes-cases.json`, which the Swift twins assert
// (`JovenesClassesTests.swift`). The door runs the same TS functions again (and the server creates from `bookRows`),
// so a twin that drifts shows a wrong list or costs a round trip, never a bad write.
// Regenerate after a deliberate change with `UPDATE_JOVENES_CLASSES_CONTRACT=1 npx vitest run <this file>`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { bookForm, bookProblem, bookRows, classForm, classProblem, type BookForm, type ClassForm } from "../jovenesClassesModel";
import type { LessonTrack } from "../ministryLesson";

const FIXTURE = path.resolve(__dirname, "../../../native/contract/jovenes-classes-cases.json");

const base = classForm("otro-nivel", "2026-12-15", "Romanos");
const cls = (patch: Partial<ClassForm>): ClassForm => ({ ...base, ...patch });
const CLASS: ClassForm[] = [
  base,
  cls({ series: "" }),
  cls({ series: "   " }),
  cls({ series: "x".repeat(81) }),
  cls({ series: " Romanos " }),
  cls({ date: "" }),
  cls({ date: "2026-12-1" }),
  cls({ time: "7:40" }),
  cls({ time: "24:00" }),
  cls({ time: "" }),
  cls({ responsable: { member: null, name: "  " } }),
  cls({ responsable: { member: null, name: "Todos" } }),
  cls({ track: "sin_clase" as LessonTrack, responsable: { member: null, name: null } }),
];

const book = (patch: Partial<BookForm>): BookForm => ({ ...bookForm("otro-nivel", "2026-12-15"), series: "Romanos", ...patch });
const BOOK_PROBLEMS: BookForm[] = [
  book({}),
  book({ series: "" }),
  book({ series: "x".repeat(81) }),
  book({ firstChapter: 0 }),
  book({ firstChapter: 1000 }),
  book({ firstChapter: 1.5 }),
  book({ count: 0 }),
  book({ count: 61 }),
  book({ count: 60 }),
  book({ firstDate: "" }),
  book({ everyDays: 0 }),
  book({ everyDays: 61 }),
  book({ time: "11.40" }),
  book({ rotation: [{ member: null, name: " " }] }),
];

// A12: a month end, a year end and 29 February, a rotation that wraps, and a typed name.
const ROWS: BookForm[] = [
  book({ count: 4, firstDate: "2026-12-19", everyDays: 7, rotation: [{ member: "m-anel", name: null }, { member: null, name: "Todos" }, { member: "m-pau", name: null }] }),
  book({ count: 3, firstDate: "2027-01-30", everyDays: 14, firstChapter: 5 }),
  book({ count: 3, firstDate: "2028-02-22", everyDays: 7, published: true }),
  book({ count: 2, firstDate: "2026-12-31", everyDays: 1, time: "", place: "" }),
];

describe("J2b's phone-side class rules (native/contract/jovenes-classes-cases.json)", () => {
  it("matches the fixture", () => {
    const cases = {
      _comment:
        "J2b spec D4d/D7/A8/A12: the web's own checks and the «Nuevo libro» rows over fixed cases; the Swift twins must answer the same. Built by app/utils/__tests__/jovenesClassesCases.test.ts.",
      classProblem: CLASS.map((form) => ({ form, problem: classProblem(form) })),
      bookProblem: BOOK_PROBLEMS.map((form) => ({ form, problem: bookProblem(form) })),
      bookRows: ROWS.map((form) => ({
        form,
        rows: bookRows(form).map((r) => ({ date: r.date, title: r.title, responsable: r.responsable, published: r.published, time: r.time, place: r.place })),
      })),
    };
    const built = `${JSON.stringify(cases, null, 2)}\n`;
    if (process.env.UPDATE_JOVENES_CLASSES_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
  });
});
