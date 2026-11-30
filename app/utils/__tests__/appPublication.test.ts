// The iPhone's «Publicación» answer (A-W3 spec D2): header, team and setlist from the ONE snapshot
// the revision comes from, names only, and the display gates (`canPublish`, `canOverride`,
// `canUnpublish`) at least as strict as the web's.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// The Sanity client is mocked only so the bundle (and its real request parsers) can load.
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));

import { buildAppPublication } from "../appPublication";
import { appPublishBody, appUnpublishBody } from "../appPublicationDoor";
import { parsePublishReadyRequest, parseUnpublishRequest } from "../publishReadyBundle";
import type { AssembledService, ServiceReadinessSources } from "../publishReadyBundle";
import type { PublishRefusal } from "@/app/mcp/reads/publishRefusal";

const ROLE = {
  _id: "sun-1",
  _rev: "r1",
  _type: "sunday_role",
  published: false,
  week: "2099-01-04",
  Lead: [{ _key: "l1", _type: "reference", _ref: "m1" }],
  BGVs: [
    { _key: "b1", _type: "reference", _ref: "m2" },
    { _key: "b2", _type: "reference", _ref: "ghost" },
  ],
  Chorus: [],
  instruments: [{ _key: "i1", _type: "instrument_slot", instrument: "Bajo", person: { _type: "reference", _ref: "m3" } }],
  foh_team: [{ _key: "f1", _type: "foh_slot", role: "Sonido", person: { _type: "reference", _ref: "m4" } }],
};
const MEMBERS = [
  { _id: "m1", _rev: "a", member_name: "Luis Peralta", alias: "Luis" },
  { _id: "m2", _rev: "a", member_name: "Anel" },
  { _id: "m3", _rev: "a", member_name: "Beto" },
  { _id: "m4", _rev: "a", alias: "Caro" },
];

function sources(role: Record<string, unknown> = ROLE, withRecord = true) {
  return {
    rolesById: new Map([[String(role._id), role]]),
    roleSummary: {
      targets: withRecord
        ? [{ canonicalIds: [role._id], records: [{ id: role._id, rev: role._rev, members: MEMBERS }] }]
        : [],
      recordIssues: [],
      lockIssues: [],
    },
  } as unknown as Pick<ServiceReadinessSources, "rolesById" | "roleSummary">;
}

const assembled = (over: { publishState?: string; setlistStatus?: string; observation?: unknown } = {}) =>
  ({
    readiness: { publishState: over.publishState ?? "draft", setlistStatus: over.setlistStatus ?? "ready" },
    observation: "observation" in over ? over.observation : { roleRev: "r1", role: ROLE },
  }) as unknown as AssembledService;

const refusal = (over: Partial<PublishRefusal> = {}): PublishRefusal => ({
  ready: true,
  refusals: [],
  copy: [],
  blockers: { hard: [], workflow: [] },
  blockerCopy: { hard: [], workflow: [] },
  ...over,
});

describe("buildAppPublication", () => {
  it("names the service, its team by seat and its setlist from the snapshot — names only", () => {
    const answer = buildAppPublication(sources(), "sun-1", assembled(), refusal())!;
    expect(answer.service).toEqual({ id: "sun-1", kind: "sunday", date: "2099-01-04", time: null, title: "Domingo", leads: ["Luis"] });
    expect(answer.team).toEqual([
      { seat: "Líder", names: ["Luis"] },
      { seat: "Voces", names: ["Anel"] },
      { seat: "Bajo", names: ["Beto"] },
      { seat: "Sonido", names: ["Caro"] },
    ]);
    expect(answer.setlist).toBe("ready");
    expect(answer).toMatchObject({ state: "draft", rev: "r1", ready: true, canPublish: true, canOverride: false, canUnpublish: false });
    expect(answer.assignees).toBe(5);
    const text = JSON.stringify(answer);
    for (const id of ["m1", "m2", "m3", "m4", "ghost"]) expect(text).not.toContain(`"${id}"`);
  });

  it("a special keeps its name and a valid time", () => {
    const special = { ...ROLE, _id: "spc-1", _type: "special_role", week: undefined, date: "2099-01-06", time: "19:30", service_name: "Noche  de alabanza" };
    const answer = buildAppPublication(sources(special), "spc-1", assembled({ observation: { roleRev: "r1", role: special } }), refusal())!;
    expect(answer.service).toMatchObject({ kind: "special", date: "2099-01-06", time: "19:30", title: "Noche de alabanza" });
  });

  it("workflow blockers only: override offered, with the codes and words in order", () => {
    const answer = buildAppPublication(
      sources(),
      "sun-1",
      assembled({ setlistStatus: "incomplete" }),
      refusal({
        ready: false,
        refusals: ["not_ready"],
        copy: ["no cumple"],
        blockers: { hard: [], workflow: ["incomplete_setlist", "active_proposal"] },
        blockerCopy: { hard: [], workflow: ["el setlist está incompleto o falta", "hay una propuesta activa"] },
      }),
    )!;
    expect(answer).toMatchObject({ canPublish: false, canOverride: true, setlist: "incomplete" });
    expect(answer.workflow).toEqual([
      { code: "incomplete_setlist", label: "el setlist está incompleto o falta" },
      { code: "active_proposal", label: "hay una propuesta activa" },
    ]);
  });

  it("a hard blocker, or any refusal besides not_ready, offers no publish at all", () => {
    const hard = buildAppPublication(
      sources(),
      "sun-1",
      assembled({ setlistStatus: "duplicate" }),
      refusal({
        ready: false,
        refusals: ["hard_integrity_blocker", "not_ready"],
        copy: ["integridad", "no cumple"],
        blockers: { hard: ["setlist_duplicate"], workflow: ["active_proposal"] },
        blockerCopy: { hard: ["hay setlists duplicados"], workflow: ["hay una propuesta activa"] },
      }),
    )!;
    expect(hard).toMatchObject({ canPublish: false, canOverride: false, setlist: "other" });
    expect(hard.hard).toEqual([{ code: "setlist_duplicate", label: "hay setlists duplicados" }]);

    const unusable = buildAppPublication(
      sources(),
      "sun-1",
      assembled(),
      refusal({ ready: false, refusals: ["unusable_observation", "not_ready"], copy: ["x", "y"], blockers: { hard: [], workflow: ["team_empty"] }, blockerCopy: { hard: [], workflow: ["z"] } }),
    )!;
    expect(unusable).toMatchObject({ canPublish: false, canOverride: false });
    expect(unusable.refusals.map((r) => r.code)).toEqual(["unusable_observation", "not_ready"]);
  });

  it("published: unpublish offered, publish never", () => {
    const answer = buildAppPublication(
      sources({ ...ROLE, published: true }),
      "sun-1",
      assembled({ publishState: "published" }),
      refusal({ ready: false, refusals: ["already_published"], copy: ["ya está publicado"] }),
    )!;
    expect(answer).toMatchObject({ state: "published", canPublish: false, canOverride: false, canUnpublish: true, rev: "r1" });
  });

  it("no observation (a role the unpublish writer always refuses): neither action is offered (A1)", () => {
    const answer = buildAppPublication(
      sources({ ...ROLE, published: true }, false),
      "sun-1",
      assembled({ publishState: "published", observation: null }),
      refusal({ ready: false, refusals: ["hard_integrity_blocker", "unusable_observation"], copy: ["a", "b"], blockers: { hard: ["invalid_record"], workflow: [] }, blockerCopy: { hard: ["inválido"], workflow: [] } }),
    )!;
    expect(answer).toMatchObject({ rev: "r1", canUnpublish: false, canPublish: false, team: [], assignees: 0 });
    expect(answer.service.leads).toEqual([]);

    const draft = buildAppPublication(sources(ROLE, false), "sun-1", assembled({ observation: null }), refusal({ ready: false, refusals: ["unusable_observation"], copy: ["b"] }))!;
    expect(draft).toMatchObject({ canPublish: false, canOverride: false, canUnpublish: false });
  });

  it("an observation whose revision disagrees with the document turns every action off", () => {
    const answer = buildAppPublication(sources(), "sun-1", assembled({ observation: { roleRev: "other", role: ROLE } }), refusal())!;
    expect(answer).toMatchObject({ rev: null, canPublish: false, canOverride: false, canUnpublish: false });
  });

  it("a failed non-roles source reads as source_unready: no publish, unpublish kept", () => {
    const answer = buildAppPublication(
      sources({ ...ROLE, published: true }),
      "sun-1",
      assembled({ publishState: "published", setlistStatus: "unknown" }),
      refusal({ ready: false, refusals: ["hard_integrity_blocker", "already_published"], copy: ["a", "b"], blockers: { hard: ["source_unready"], workflow: [] }, blockerCopy: { hard: ["faltan datos por cargar"], workflow: [] } }),
    )!;
    expect(answer).toMatchObject({ canPublish: false, canUnpublish: true, setlist: "other" });
    expect(answer.hard[0]).toEqual({ code: "source_unready", label: "faltan datos por cargar" });
  });

  it("no canonical document, or not a publishable type, is null (the door answers 404)", () => {
    expect(buildAppPublication(sources(), "nope", assembled(), refusal())).toBeNull();
    const song = { ...ROLE, _type: "featuredSongs" };
    expect(buildAppPublication(sources(song), "sun-1", assembled(), refusal())).toBeNull();
  });
});

describe("the doors' writer bodies (A-W3 D3, D4)", () => {
  it("publish: { rev } is ready, { rev, acknowledgedBlockers } is override; nothing else the client sent passes", () => {
    expect(appPublishBody("sun-1", { rev: "r1", mode: "recover", roles: [{ id: "x" }] })).toEqual({
      ok: true,
      body: { mode: "ready", roles: [{ id: "sun-1", rev: "r1" }] },
    });
    expect(appPublishBody("sun-1", { rev: "r1", acknowledgedBlockers: ["team_empty"] })).toEqual({
      ok: true,
      body: { mode: "override", roles: [{ id: "sun-1", rev: "r1", acknowledgedBlockers: ["team_empty"] }] },
    });
  });

  it("a body that is not an object, a missing rev or bad acknowledgements are refused before any writer", () => {
    for (const raw of [null, [], "r1", 3]) expect(appPublishBody("sun-1", raw)).toMatchObject({ ok: false, body: { details: { issues: ["body"] } } });
    expect(appPublishBody("sun-1", {})).toMatchObject({ ok: false, body: { details: { issues: ["rev"] } } });
    expect(appPublishBody("sun-1", { rev: "r1", acknowledgedBlockers: "team_empty" })).toMatchObject({ ok: false });
    expect(appPublishBody("sun-1", { rev: "r1", acknowledgedBlockers: [1] })).toMatchObject({ ok: false });
    for (const raw of [null, [], {}]) expect(appUnpublishBody("sun-1", raw)).toMatchObject({ ok: false });
  });

  it("the bodies the doors build pass the writers' REAL parsers", () => {
    const ready = appPublishBody("sun-1", { rev: "r1" });
    const override = appPublishBody("sun-1", { rev: "r1", acknowledgedBlockers: ["team_empty", "incomplete_setlist"] });
    const unpublish = appUnpublishBody("sun-1", { rev: "r1" });
    if (!ready.ok || !override.ok || !unpublish.ok) throw new Error("built");
    expect(parsePublishReadyRequest(ready.body).ok).toBe(true);
    expect(parsePublishReadyRequest(override.body).ok).toBe(true);
    expect(parseUnpublishRequest(unpublish.body).ok).toBe(true);
  });
});

describe("native/contract/publication-bodies.json (A-W3 A8)", () => {
  const fixture = JSON.parse(
    readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../native/contract/publication-bodies.json"), "utf8"),
  ) as { cases: { name: string; door: "publish" | "unpublish"; body: unknown; writer: unknown }[] };

  it.each(fixture.cases.map((c) => [c.name, c] as const))("%s: the door builds the writer body the real parser accepts", (_name, c) => {
    const built = c.door === "publish" ? appPublishBody("sun-1", c.body) : appUnpublishBody("sun-1", c.body);
    if (!built.ok) throw new Error("refused");
    expect(built.body).toEqual(c.writer);
    const parsed = c.door === "publish" ? parsePublishReadyRequest(built.body) : parseUnpublishRequest(built.body);
    expect(parsed.ok).toBe(true);
  });
});
