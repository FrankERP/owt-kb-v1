// The native app's «Editar setlist» rules (A-W5, spec `2026-12-03-native-setlist-edit-design.md`
// D5–D7, D10): the phone's read is the web GET's body under the web editor's own gate, the save body
// is the web editor's plus the date, and the answer is a closed list of codes with no writer text.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  APP_SETLIST_CODES,
  APP_SETLIST_SAVE_BODY,
  appSetlistAnswer,
  buildAppSetlistEditor,
  editorSongIds,
  keyTooLongPosition,
  leadersOutsideRoster,
  normalizePlayKey,
  setlistWriterBody,
  type AppSetlistCode,
  type AppSetlistEditor,
} from "@/app/utils/appSetlistEdit";
import { buildSetlistRead, canEditSetlistResponse } from "@/app/utils/setlistReadContract";
import type { SetlistEditorBody } from "@/app/utils/setlistEditorRead";

const FIXTURE = JSON.parse(
  readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../native/contract/setlist-edit-bodies.json"), "utf8"),
) as {
  reads: { name: string; read: SetlistEditorBody; names: Record<string, string>; previousKeys: Record<string, string[]>; answer: AppSetlistEditor }[];
  saveBodies: { name: string; rows: { playKey: string }[]; body: unknown }[];
  codes: string[];
};

const ROLE: AppSetlistEditor["role"] = { id: "sun-8", kind: "sunday", date: "2099-01-04", title: "Domingo", published: true, worshipNight: false };

const row = (key: string, ref: string, over: Record<string, unknown> = {}) => ({
  _key: key,
  play_key: "G",
  medley_tag: null,
  leadIds: null,
  songRef: ref,
  song: { _id: ref, title: "T", author: "A", key: "G", slug: "s" },
  ...over,
});

const build = (read: unknown) =>
  buildAppSetlistEditor({ role: ROLE, read: read as SetlistEditorBody, names: new Map(), previousKeys: new Map() });

describe("the read (D5): the web editor's own gate over the web GET's body", () => {
  const states: [string, unknown][] = [
    ["none", buildSetlistRead([], [], {})],
    ["single empty", buildSetlistRead([{ id: "s", rev: "r", songs: [] }], [], {})],
    ["single incomplete", buildSetlistRead([{ id: "s", rev: "r", songs: [row("k1", "a", { play_key: null })] }], [], {})],
    ["single ready", buildSetlistRead([{ id: "s", rev: "r", songs: [row("k1", "a")] }], [], {})],
    ["single invalid (dangling)", buildSetlistRead([{ id: "s", rev: "r", songs: [row("k1", "a", { song: null })] }], [], {})],
    ["single invalid (duplicate key)", buildSetlistRead([{ id: "s", rev: "r", songs: [row("k1", "a"), row("k1", "b")] }], [], {})],
    ["duplicate", buildSetlistRead([{ id: "a", rev: "1", songs: [] }, { id: "b", rev: "1", songs: [] }], [], {})],
    ["draft_conflict", buildSetlistRead([{ id: "a", rev: "1", songs: [] }], ["drafts.a"], {})],
    ["invalid target", buildSetlistRead([{ id: "", rev: "1", songs: [] }], [], {})],
    ["malformed", { targetState: "single", songs: [], recentSongs: {}, setlistId: "s" }],
  ];

  it.each(states)("%s: editable and issue are canEditSetlistResponse's", (_name, read) => {
    const decision = canEditSetlistResponse(read);
    const answer = build(read);
    expect(answer.editable).toBe(decision.editable);
    expect(answer.issue).toBe(decision.editable ? null : decision.issue);
    if (!answer.editable) {
      // Nothing to save over: no rows, no observation.
      expect(answer.songs).toEqual([]);
      expect(answer).not.toHaveProperty("observed");
    } else {
      expect(answer.observed).toEqual((read as { observed: unknown }).observed);
    }
  });

  it("matches the contract fixture's answers", () => {
    for (const entry of FIXTURE.reads) {
      const answer = buildAppSetlistEditor({
        role: entry.answer.role,
        read: entry.read,
        names: new Map(Object.entries(entry.names)),
        previousKeys: new Map(Object.entries(entry.previousKeys)),
      });
      expect(answer, entry.name).toEqual(entry.answer);
    }
  });

  it("names a leader who left Lead from the names read, and marks them", () => {
    const wn = FIXTURE.reads.find((r) => r.name.includes("stale"))!;
    expect(leadersOutsideRoster(wn.read)).toEqual(["m-gone"]);
    const lead = wn.answer.songs[0].leads.find((l) => l.id === "m-gone");
    expect(lead).toEqual({ id: "m-gone", name: "Carla", inLead: false });
    // An id no read names is still listed, unnamed: the phone says «Alguien que ya no está en Lead».
    const unnamed = buildAppSetlistEditor({ role: wn.answer.role, read: wn.read, names: new Map(), previousKeys: new Map() });
    expect(unnamed.songs[0].leads[1]).toEqual({ id: "m-gone", name: null, inLead: false });
  });

  it("carries no leaders and no roster off a worship night", () => {
    const read = { ...buildSetlistRead([{ id: "s", rev: "r", songs: [row("k1", "a", { leadIds: ["m-a"] })] }], [], {}), leadRoster: [{ id: "m-a", name: "Anel" }] };
    const answer = build(read);
    expect(answer.songs[0].leads).toEqual([]);
    expect(answer.leadRoster).toEqual([]);
  });

  it("asks «Tonos anteriores» for the listed songs, once each", () => {
    const read = buildSetlistRead([{ id: "s", rev: "r", songs: [row("k1", "a"), row("k2", "b"), row("k3", "a")] }], [], {});
    expect(editorSongIds(read)).toEqual(["a", "b"]);
  });
});

describe("the save body (D6)", () => {
  it("accepts every body of the contract fixture, keys normalized as the writer normalizes them", () => {
    for (const entry of FIXTURE.saveBodies) {
      const parsed = APP_SETLIST_SAVE_BODY.safeParse(entry.body);
      expect(parsed.success, entry.name).toBe(true);
      if (!parsed.success) continue;
      expect(keyTooLongPosition(parsed.data)).toBeNull();
      expect(parsed.data.songs.map((s) => s.play_key)).toEqual(entry.rows.map((r) => normalizePlayKey(r.playKey)));
    }
  });

  const base = { date: "2099-01-04", observed: { state: "none" }, songs: [{ songId: "song-1", play_key: "G" }] };
  it.each([
    ["an unknown key", { ...base, extra: 1 }],
    ["a bad date", { ...base, date: "2099-1-4" }],
    ["a draft song id", { ...base, songs: [{ songId: "drafts.song-1", play_key: "G" }] }],
    ["an empty medley tag", { ...base, songs: [{ songId: "song-1", play_key: "G", medley_tag: "" }] }],
    ["a repeated leader", { ...base, songs: [{ songId: "song-1", play_key: "G", leadIds: ["m-a", "m-a"] }] }],
    ["three leaders", { ...base, songs: [{ songId: "song-1", play_key: "G", leadIds: ["a", "b", "c"] }] }],
    ["61 rows", { ...base, songs: Array.from({ length: 61 }, () => ({ songId: "song-1", play_key: "G" })) }],
    ["a single observation without a rev", { ...base, observed: { state: "single", id: "x" } }],
  ])("refuses %s", (_name, body) => {
    expect(APP_SETLIST_SAVE_BODY.safeParse(body).success).toBe(false);
  });

  it("answers a key over 24 characters with its row, rather than letting the writer store it blank", () => {
    const parsed = APP_SETLIST_SAVE_BODY.parse({ ...base, songs: [{ songId: "a", play_key: "G" }, { songId: "b", play_key: "x".repeat(25) }] });
    expect(keyTooLongPosition(parsed)).toBe(2);
    expect(keyTooLongPosition(APP_SETLIST_SAVE_BODY.parse({ ...base, songs: [{ songId: "a", play_key: "x".repeat(24) }] }))).toBeNull();
  });

  it("builds the web editor's body with the identity from the role: a special carries roleId, a weekend never", () => {
    const body = APP_SETLIST_SAVE_BODY.parse({ ...base, songs: [{ songId: "a", play_key: "G" }, { songId: "b", play_key: "A", medley_tag: "m", leadIds: ["x"] }] });
    expect(setlistWriterBody("sunday", "2099-01-04", "sun-8", body)).toEqual({
      week: "2099-01-04",
      type: "sunday",
      observed: { state: "none" },
      songs: [
        { songId: "a", play_key: "G", medley_tag: null, leadIds: [] },
        { songId: "b", play_key: "A", medley_tag: "m", leadIds: ["x"] },
      ],
    });
    expect(setlistWriterBody("special", "2099-01-10", "sp-1", body)).toMatchObject({ type: "special", roleId: "sp-1", week: "2099-01-10" });
  });
});

describe("the answers (D7, D10)", () => {
  it("pins every code a save can answer: the writer's union plus the door's own, as the fixture lists them", () => {
    const all: Record<AppSetlistCode, true> = {
      idempotency_mismatch: true,
      idempotency_key_retired: true,
      bootstrap_completed_reload: true,
      bootstrap_outcome_unknown: true,
      target_has_orphaned_dependencies: true,
      role_date_has_dependencies: true,
      role_has_dependencies: true,
      legacy_approval_unverified: true,
      stale_revision: true,
      ambiguous_target: true,
      integrity_conflict: true,
      invalid_request: true,
      forbidden: true,
      not_found: true,
      date_changed: true,
      invalid_content: true,
      unknown_song: true,
      key_too_long: true,
      leads_not_allowed: true,
      lead_changed: true,
      outcome_unknown: true,
      unavailable: true,
    };
    expect([...APP_SETLIST_CODES].sort()).toEqual(Object.keys(all).sort());
    expect([...FIXTURE.codes].sort()).toEqual(Object.keys(all).sort());
  });

  it("a landed save is { ok, created } and nothing else", () => {
    expect(appSetlistAnswer({ ok: true, status: 200, body: { ok: true, setlistId: "x", created: true } })).toEqual({
      status: 200,
      body: { ok: true, created: true },
    });
  });

  it("a refusal keeps the writer's status, code and detail, never its message, issues or details", () => {
    const answer = appSetlistAnswer({
      ok: false,
      status: 409,
      body: { error: "stale_revision", message: "Someone else changed this first.", conflict: true, details: { detail: "revision_moved", week: "2099-01-04", server: {} } },
    });
    expect(answer).toEqual({ status: 409, body: { refused: true, code: "stale_revision", detail: "revision_moved" } });
    const unknown = appSetlistAnswer({ ok: false, status: 409, body: { error: "bootstrap_outcome_unknown", message: "m", conflict: true } });
    expect(unknown).toEqual({ status: 409, body: { refused: true, code: "bootstrap_outcome_unknown" } });
  });

  it("answers the writer's 400 on a row's leaders as lead_changed: Lead moved after the door's check", () => {
    const answer = appSetlistAnswer({
      ok: false,
      status: 400,
      body: { error: "invalid_request", message: "m", conflict: false, details: { issues: ["songs[1].leadIds"] } },
    });
    expect(answer).toEqual({ status: 409, body: { refused: true, code: "lead_changed", position: 2 } });
    const other = appSetlistAnswer({ ok: false, status: 400, body: { error: "invalid_request", details: { issues: ["songs[0].songId"] } } });
    expect(other).toEqual({ status: 400, body: { refused: true, code: "invalid_request" } });
  });

  it("answers a code outside the union as a reload, never as «maybe»", () => {
    expect(appSetlistAnswer({ ok: false, status: 500, body: { error: "boom" } })).toEqual({
      status: 409,
      body: { refused: true, code: "integrity_conflict" },
    });
  });
});
