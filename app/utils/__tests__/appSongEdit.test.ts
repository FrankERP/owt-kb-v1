// N-S1 (spec 2026-12-10-native-songs-design.md): the pure half of the iPhone's song doors — the wire
// schemas (one op per field, the caps, the create key), the create id, the structural «nothing would
// change», the editor and catalog bodies — and the contract fixture `native/contract/song-edit-bodies.json`
// the XCTest decodes. Regenerate the fixture after a deliberate change with
// `UPDATE_SONG_EDIT_CONTRACT=1 npx vitest run app/utils/__tests__/appSongEdit.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

import { textToBody } from "@/app/utils/lyrics";
import { applySongEdits, cleanEdits, type SongCatalog } from "@/app/utils/songEdits";
import { buildSongPatch, songSlug } from "@/app/utils/songSaveCommit";
import {
  APP_SONG_COPY,
  APP_SONG_CREATE_BODY,
  APP_SONG_PATCH_BODY,
  APP_TAG_BODY,
  EMPTY_SONG,
  appSongCreateId,
  buildAppSongCatalog,
  buildAppSongEditor,
  normalizeAppEdits,
  songRefusal,
  unchangedAgainstStored,
  type StoredSongForCompare,
} from "../appSongEdit";

const LYRICS = "# Coro\nTú estás aquí\n**obrando** en este lugar";

const SONG: StoredSongForCompare = {
  _id: "post-1",
  _rev: "rev-1",
  title: "Way Maker",
  key: "Db",
  bpm: 68.5,
  timeSig: "6/8",
  body: textToBody(LYRICS),
  chords: [{ _key: "ch-db", key: "Db", content: "[Db]Tú estás aquí" }],
  tagRefs: ["tag-ador", "tag-ghost"],
  authorRefs: ["author-sinach"],
  referenceLinks: [{ label: "Spotify", url: "https://open.spotify.com/x" }],
  tutorials2: [{ title: "", url: "https://t.test/k" }],
  musicalReferenceUrl: "https://youtu.be/ref",
  lyricsVideoUrl: null,
  author: "Sinach",
};

const CATALOG: SongCatalog = {
  tags: [
    { _id: "tag-gozo", name: "Gozo", slug: "gozo" },
    { _id: "tag-ador", name: "Adoración", slug: "adoracion" },
    { _id: "drafts.tag-x", name: "Borrador", slug: "x" },
  ],
  authors: [
    { _id: "author-sinach", name: "Sinach", slug: "sinach" },
    { _id: "author-hs", name: " Hillsong Worship ", slug: "hillsong-worship" },
  ],
};

/** What the door's PATCH decides «unchanged» on: the writer's own patch for the applied edits. */
function unchanged(edits: unknown[]): boolean {
  const parsed = APP_SONG_PATCH_BODY.parse({ rev: "rev-1", edits });
  const applied = applySongEdits(SONG, cleanEdits(normalizeAppEdits(parsed.edits)), CATALOG);
  if (!applied.ok) throw new Error(applied.message);
  const authors = CATALOG.authors.filter((a) => (applied.raw.authorIds ?? []).includes(a._id)).map((a) => ({ _id: a._id, name: a.name ?? "" }));
  const built = buildSongPatch(applied.raw, authors, applied.newAuthors);
  if (!built.ok) throw new Error(JSON.stringify(built.body));
  return unchangedAgainstStored(SONG, built.set, built.unset);
}

describe("wire schemas (D3, D4)", () => {
  it("takes one op per field, 1…12 on a PATCH", () => {
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [{ op: "set", field: "title", value: "A" }, { op: "set", field: "key", value: "G" }] }).success).toBe(true);
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [{ op: "set", field: "title", value: "A" }, { op: "set", field: "title", value: "B" }] }).success).toBe(false);
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [{ op: "tags", ids: [] }, { op: "tags", ids: ["a"] }] }).success).toBe(false);
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [] }).success).toBe(false);
    const all = [
      ...(["title", "key", "bpm", "timeSig", "musicalReferenceUrl", "lyricsVideoUrl"] as const).map((field) => ({ op: "set", field, value: "" })),
      { op: "lyricsAll", text: "" },
      { op: "charts", list: [] },
      { op: "artists", list: [] },
      { op: "tags", ids: [] },
      { op: "links", rows: [] },
      { op: "tutorials", rows: [] },
    ];
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: all }).success).toBe(true);
  });

  it("caps each set value by field, and refuses unknown keys and ops", () => {
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [{ op: "set", field: "title", value: "x".repeat(201) }] }).success).toBe(false);
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [{ op: "set", field: "bpm", value: "12345678901" }] }).success).toBe(false);
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [{ op: "set", field: "lyricsVideoUrl", value: "h".repeat(2000) }] }).success).toBe(true);
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [{ op: "replaceLyrics", replace: "a", with: "b" }] }).success).toBe(false);
    expect(APP_SONG_PATCH_BODY.safeParse({ rev: "r", edits: [{ op: "tags", ids: [], extra: 1 }] }).success).toBe(false);
  });

  it("a create needs a UUID key and 1…11 edits", () => {
    const createKey = "3F2504E0-4F89-11D3-9A0C-0305E82C3301";
    expect(APP_SONG_CREATE_BODY.safeParse({ createKey, edits: [{ op: "set", field: "title", value: "A" }] }).success).toBe(true);
    expect(APP_SONG_CREATE_BODY.safeParse({ createKey: "nope", edits: [{ op: "set", field: "title", value: "A" }] }).success).toBe(false);
    expect(APP_TAG_BODY.safeParse({ name: "Fe" }).success).toBe(true);
  });

  it("sends a whitespace-only lyric as no lyric", () => {
    expect(normalizeAppEdits([{ op: "lyricsAll", text: " \n " }])).toEqual([{ op: "lyricsAll", text: "" }]);
  });
});

describe("appSongCreateId (D5)", () => {
  it("is stable per member and key, case-insensitive in the key, and differs per member", () => {
    const a = appSongCreateId("m-1", "3f2504e0-4f89-11d3-9a0c-0305e82c3301");
    expect(a).toMatch(/^post-app-[0-9a-f]{24}$/);
    expect(appSongCreateId("m-1", "3F2504E0-4F89-11D3-9A0C-0305E82C3301")).toBe(a);
    expect(appSongCreateId("m-2", "3f2504e0-4f89-11d3-9a0c-0305e82c3301")).not.toBe(a);
  });

  it("an empty song is a structural lyric", () => {
    expect(applySongEdits(EMPTY_SONG, [{ op: "lyricsAll", text: "Hola" }], CATALOG).ok).toBe(true);
  });
});

describe("unchangedAgainstStored (D4: structural, never the rendered lines)", () => {
  it("a field sent back as stored changes nothing", () => {
    expect(unchanged([{ op: "set", field: "title", value: "Way Maker" }])).toBe(true);
    expect(unchanged([{ op: "set", field: "bpm", value: "68.5" }])).toBe(true);
    expect(unchanged([{ op: "lyricsAll", text: LYRICS }])).toBe(true);
    expect(unchanged([{ op: "charts", list: [{ chartKey: "ch-db", key: "Db", content: "[Db]Tú estás aquí" }] }])).toBe(true);
    expect(unchanged([{ op: "artists", list: [{ id: "author-sinach" }] }])).toBe(true);
    expect(unchanged([{ op: "links", rows: [{ label: "Spotify", url: "https://open.spotify.com/x" }] }])).toBe(true);
  });

  it("a real change is a change, including a reorder and a dropped unknown tag", () => {
    expect(unchanged([{ op: "set", field: "bpm", value: "69" }])).toBe(false);
    expect(unchanged([{ op: "lyricsAll", text: LYRICS + "\nOtra" }])).toBe(false);
    expect(unchanged([{ op: "tags", ids: ["tag-ador"] }])).toBe(false);
    // The writer rewrites the legacy artist text from the authors: a stale text is a real change.
    expect(unchangedAgainstStored({ ...SONG, author: "Otro" }, { author: "Sinach" }, [])).toBe(false);
    expect(unchanged([{ op: "set", field: "musicalReferenceUrl", value: "" }])).toBe(false);
  });
});

describe("buildAppSongEditor / buildAppSongCatalog (D7)", () => {
  it("keeps only known tags, names the legacy artist only when no author is referenced", () => {
    const e = buildAppSongEditor({ song: SONG, catalog: CATALOG, slug: "way-maker", studioDraft: false, canDelete: true, rehearsal: true, usedBy: 4 });
    expect(e.song.tagIds).toEqual(["tag-ador"]);
    expect(e.song.legacyArtist).toBe("");
    expect(e.song.bpm).toBe("68.5");
    expect(e.song.lyricsEditable).toBe(true);
    const legacy = buildAppSongEditor({ song: { ...SONG, authorRefs: [], author: "Sinach (texto viejo)" }, catalog: CATALOG, slug: "", studioDraft: false, canDelete: false, rehearsal: false, usedBy: 0 });
    expect(legacy.song.legacyArtist).toBe("Sinach (texto viejo)");
  });

  it("the catalog drops drafts and blank names and sorts in Spanish", () => {
    const c = buildAppSongCatalog(CATALOG, ["post-9"]);
    expect(c.tags.map((t) => t.name)).toEqual(["Adoración", "Gozo"]);
    expect(c.authors.map((a) => a.name)).toEqual(["Hillsong Worship", "Sinach"]);
    expect(c.withoutLyrics).toEqual(["post-9"]);
  });
});

// ── The contract fixture ─────────────────────────────────────────────────────

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(here, "../../../native/contract/song-edit-bodies.json");

function contract() {
  const patchBody = {
    rev: "rev-1",
    edits: [
      { op: "set", field: "bpm", value: "70" },
      { op: "lyricsAll", text: LYRICS + "\nOtra línea" },
      { op: "charts", list: [{ chartKey: "ch-db", key: "Db", content: "[Db]Tú estás aquí" }, { key: "E", content: "[E]Nuevo" }] },
      { op: "artists", list: [{ id: "author-sinach" }, { name: "Elevation Worship" }] },
      { op: "tags", ids: ["tag-gozo"] },
      { op: "links", rows: [] },
      { op: "tutorials", rows: [{ title: "Teclado", url: "https://t.test/k" }] },
    ],
  };
  const createBody = {
    createKey: "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
    edits: [
      { op: "set", field: "title", value: "Canción Nueva" },
      { op: "set", field: "key", value: "Gbm" },
      { op: "artists", list: [{ name: "Elevation Worship" }] },
    ],
  };
  return {
    _comment:
      "N-S1 spec D3–D8. The song doors under /api/app/v1/admin/songs. Built by app/utils/__tests__/appSongEdit.test.ts from the door's own builders; the bodies are proven there to parse. Regenerate with UPDATE_SONG_EDIT_CONTRACT=1.",
    editorAnswer: buildAppSongEditor({ song: SONG, catalog: CATALOG, slug: "way-maker", studioDraft: false, canDelete: true, rehearsal: true, usedBy: 4 }),
    catalogAnswer: buildAppSongCatalog(CATALOG, ["post-9"]),
    patchBody,
    createBody,
    tagBody: { name: "Gozo" },
    answers: {
      saved: { songId: "post-1", slug: "way-maker", rev: "rev-2" },
      unchanged: { songId: "post-1", slug: "way-maker", rev: "rev-1", unchanged: true },
      created: { songId: appSongCreateId("m-1", createBody.createKey), slug: songSlug("Canción Nueva", "Elevation Worship"), created: true },
      deleted: { ok: true },
      tag: { tag: { id: "tag-gozo", name: "Gozo", slug: "gozo" } },
      refusals: [
        songRefusal(409, "stale_revision", APP_SONG_COPY.stale),
        songRefusal(409, "slug_taken", "Ya existe «Canción Nueva» de Elevation Worship."),
        songRefusal(409, "in_use", "No se puede borrar: un servicio o una propuesta todavía la usa. Quítala de ahí primero."),
        songRefusal(400, "catalog_changed", "Cambio 5: una de las etiquetas ya no existe; vuelve a abrir el editor."),
        songRefusal(503, "outcome_unknown", APP_SONG_COPY.unknown),
        songRefusal(404, "not_found", APP_SONG_COPY.notFound),
      ],
    },
  };
}

describe("contract fixture", () => {
  it("its bodies parse and apply", () => {
    const c = contract();
    const patch = APP_SONG_PATCH_BODY.parse(c.patchBody);
    expect(applySongEdits(SONG, cleanEdits(normalizeAppEdits(patch.edits)), CATALOG).ok).toBe(true);
    const create = APP_SONG_CREATE_BODY.parse(c.createBody);
    expect(applySongEdits(EMPTY_SONG, cleanEdits(normalizeAppEdits(create.edits)), CATALOG).ok).toBe(true);
    expect(APP_TAG_BODY.parse(c.tagBody)).toEqual({ name: "Gozo" });
  });

  it("matches the committed golden", () => {
    const actual = JSON.stringify(contract(), null, 2) + "\n";
    if (process.env.UPDATE_SONG_EDIT_CONTRACT === "1") writeFileSync(FIXTURE, actual);
    expect(readFileSync(FIXTURE, "utf8")).toBe(actual);
  });
});
