// Meetings as `readMinistryEvents` returns them (member mode), for the native app's «Jóvenes» tests (ADR-0091 J1).
// They carry everything the reader's view carries — dotted ids, member ids, the creator, a lesson — so the tests
// can prove none of it crosses. Lives under `__tests__/` on purpose: G1 (`ministryEventCoverage.test.ts`) exempts
// tests, and this file spells the dotted id.
import type { MinistryEventView } from "@/app/utils/ministryEventReads";

export const TODAY = "2026-12-10";
export const ME = "m-me";
export const SAT_UUID = "0b8c2f4e-1a2b-4c3d-8e4f-5a6b7c8d9e01";
export const CLASS_UUID = "1c9d3a5f-2b3c-4d4e-9f50-6b7c8d9e0f12";
export const PAST_UUID = "2dae4b60-3c4d-4e5f-a061-7c8d9e0f1a23";
export const JOINT_UUID = "3ebf5c71-4d5e-4f60-b172-8d9e0f1a2b34";

const person = (key: string, memberId: string | null, name: string | null, photo: string | null = null) => ({
  _key: key,
  memberId,
  name,
  photo,
  mine: memberId === ME,
});
const line = (key: string, label: string, part: MinistryEventView["program"][number]["part"], first: ReturnType<typeof person>, second: ReturnType<typeof person> | null = null, extra: Partial<MinistryEventView["program"][number]> = {}) => ({
  ...first,
  _key: key,
  label,
  note: null,
  part,
  music: null,
  helpers: null,
  second,
  ...extra,
});

export const EVENTS: MinistryEventView[] = [
  {
    _id: `ministryEvent.${PAST_UUID}`,
    rev: "rev-past",
    ministry: "jovenes",
    audience: { kind: "ministry" },
    kind: "saturday",
    date: "2026-12-05",
    time: "18:00",
    arrival: null,
    title: null,
    notes: "Gracias a todos",
    place: "Oasis Tlalpan",
    lesson: null,
    published: true,
    seats: [{ ...person("s1", "m-anel", "Anel", "https://cdn.sanity.io/images/p/d/anel.jpg"), role: "encargado" }],
    program: [],
    createdById: "m-creator",
    createdByName: "Creator",
  },
  {
    _id: `ministryEvent.${SAT_UUID}`,
    rev: "rev-sat",
    ministry: "jovenes",
    audience: { kind: "ministry" },
    kind: "saturday",
    date: "2026-12-12",
    time: "18:00",
    arrival: "17:30",
    title: null,
    notes: null,
    place: "Oasis Tlalpan",
    lesson: null,
    published: true,
    seats: [
      { ...person("s1", ME, "Frank"), role: "encargado" },
      { ...person("s2", "m-pau", "Pau", "https://cdn.sanity.io/images/p/d/pau.jpg"), role: "comparte" },
    ],
    program: [
      line("l1", "Oración", "oracion", person("l1", ME, "Frank")),
      line("l2", "Dinámica 1", "dinamica1", person("l2", "m-lu", "Lu"), person("l2", "m-mau", "Mau"), { note: "Carrera de relevos", helpers: "Toño" }),
      line("l3", "Anuncios", null, person("l3", null, null)),
    ],
    createdById: "m-creator",
    createdByName: "Creator",
  },
  {
    _id: `ministryEvent.${CLASS_UUID}`,
    rev: "rev-class",
    ministry: "jovenes",
    audience: { kind: "groups", groups: ["otro-nivel"] },
    kind: "group",
    date: "2026-12-15",
    time: "19:30",
    arrival: null,
    title: "Clase: Romanos",
    notes: null,
    place: null,
    lesson: { series: "SerieOculta", track: "libro", done: false },
    published: true,
    seats: [{ ...person("s1", "m-anel", "Anel"), role: "encargado" }],
    program: [],
    createdById: "m-anel",
    createdByName: "Anel",
  },
  {
    _id: `ministryEvent.${JOINT_UUID}`,
    rev: "rev-joint",
    ministry: "jovenes",
    audience: { kind: "groups", groups: ["otro-nivel", "invencibles"] },
    kind: "joint",
    date: "2027-01-09",
    time: null,
    arrival: null,
    title: null,
    notes: null,
    place: null,
    lesson: null,
    published: true,
    seats: [{ ...person("s1", ME, "Frank"), role: "comparte" }],
    program: [],
    createdById: "m-creator",
    createdByName: "Creator",
  },
];

export const SETS = new Map([["2026-12-12", [{ title: "Way Maker", key: "E" }, { title: "Rey de reyes", key: null }]]]);

/** A Jóvenes member of Otro Nivel, no level. */
export const MEMBER_ACCESS = {
  active: true,
  role: "member" as const,
  ministries: ["jovenes" as const],
  managesMinistries: [],
  ministryRoles: [{ ministry: "jovenes" as const, level: "member" as const, groups: ["otro-nivel"], leaderOf: [] }],
};
