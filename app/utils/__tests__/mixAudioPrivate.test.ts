import { describe, expect, it } from "vitest";
import { parse, evaluate } from "groq-js";

import { HIDDEN_AUDIO_TRACK_URLS, HIDDEN_MIX_AUDIO_KEYS, MIX_AUDIO_FILE, mergeAudioTrackUrls, mixAudioDocId, mixDownloadName } from "../mixAudioPrivate";
import { APP_MIX_AUDIO_QUERY, APP_SONG_QUERY } from "../appSongs";

// A song that moved (its file on the hidden document), one that did not, and the assets.
const DATASET = [
  { _id: "p1", _type: "post", title: "Moved", slug: { current: "moved" },
    rehearsalMixes: [{ _key: "a", kind: "up", track: "Keys", tone: "C" }, { _key: "b", kind: "full", tone: "C", audioFile: { asset: { _ref: "file-b" } } }],
    audioTracks: [{ _key: "t1", title: "T", tone: "C" }] },
  { _id: "rehearsalMixAudio.p1", _type: "rehearsalMixAudio",
    mixes: [{ _key: "a", filename: "A.mp3", audioFile: { asset: { _ref: "file-a" } } }],
    audioTracks: [{ _key: "t1", audioFile: { asset: { _ref: "file-t" } } }] },
  { _id: "p2", _type: "post", title: "Old", slug: { current: "old" },
    rehearsalMixes: [{ _key: "c", kind: "up", track: "Bass", tone: "D", audioFile: { asset: { _ref: "file-c" } } }] },
  ...["a", "b", "c", "t"].map((k) => ({ _id: `file-${k}`, _type: "sanity.fileAsset", url: `https://cdn.sanity.io/files/x/y/${k}.mp3` })),
];
async function run(query: string, params: Record<string, unknown> = {}) {
  return (await evaluate(parse(query, { params }), { dataset: DATASET, params })).get();
}

describe("mix audio reads (ADR-0097)", () => {
  it("the hidden document's id is dotted, so an untokened read never serves it", () => {
    expect(mixAudioDocId("p1")).toBe("rehearsalMixAudio.p1");
  });

  it("a mix plays from the hidden document, from the post before its song moved, and is absent otherwise", async () => {
    const q = `*[_type == "post" && _id == $id][0]{ "url": ${MIX_AUDIO_FILE}.asset->url }.url`;
    expect(await run(q, { id: "p1", key: "a" })).toBe("https://cdn.sanity.io/files/x/y/a.mp3");
    expect(await run(q, { id: "p1", key: "b" })).toBe("https://cdn.sanity.io/files/x/y/b.mp3");
    expect(await run(q, { id: "p2", key: "c" })).toBe("https://cdn.sanity.io/files/x/y/c.mp3");
    expect(await run(q, { id: "p2", key: "zz" })).toBeNull();
  });

  it("the app's audio read resolves both shapes by slug", async () => {
    expect(await run(APP_MIX_AUDIO_QUERY, { slug: "moved", key: "a" })).toBe("https://cdn.sanity.io/files/x/y/a.mp3");
    expect(await run(APP_MIX_AUDIO_QUERY, { slug: "old", key: "c" })).toBe("https://cdn.sanity.io/files/x/y/c.mp3");
  });

  it("the app's song read lists the moved keys, so a mix without a file on the post still plays", async () => {
    const row = (await run(APP_SONG_QUERY, { slug: "moved", me: "nobody" })) as { hiddenAudioKeys: string[] };
    expect(row.hiddenAudioKeys).toEqual(["a"]);
  });

  it("the older tracks' URLs come from the hidden document by key", async () => {
    const hidden = await run(`*[_id == "p1"][0]{ "h": ${HIDDEN_AUDIO_TRACK_URLS} }.h`);
    expect(hidden).toEqual([{ _key: "t1", audioFileURL: "https://cdn.sanity.io/files/x/y/t.mp3" }]);
    expect(await run(`*[_id == "p1"][0]{ "k": ${HIDDEN_MIX_AUDIO_KEYS} }.k`)).toEqual(["a"]);
  });
});

describe("mergeAudioTrackUrls", () => {
  it("keeps the post's own URL, fills a moved one from the hidden list, drops a track with neither", () => {
    const rows = [
      { _key: "a", title: "A", audioFileURL: "https://cdn.sanity.io/a.mp3" },
      { _key: "b", title: "B", audioFileURL: null },
      { _key: "c", title: "C", audioFileURL: null },
    ];
    expect(mergeAudioTrackUrls(rows, [{ _key: "b", audioFileURL: "https://cdn.sanity.io/b.mp3" }])).toEqual([
      { _key: "a", title: "A", audioFileURL: "https://cdn.sanity.io/a.mp3" },
      { _key: "b", title: "B", audioFileURL: "https://cdn.sanity.io/b.mp3" },
    ]);
    expect(mergeAudioTrackUrls(null, null)).toEqual([]);
  });
});

describe("mixDownloadName", () => {
  it("names the file from the song, the instrument and the key", () => {
    expect(mixDownloadName({ title: "Amor", kind: "up", track: "EG 1", tone: "C" }, "k")).toBe("Amor - EG 1 - C.mp3");
    expect(mixDownloadName({ title: "Amor", kind: "full", tone: "D" }, "k")).toBe("Amor - Banda completa - D.mp3");
  });
  it("strips characters a file name cannot hold, and falls back to the key", () => {
    expect(mixDownloadName({ title: 'A/B: "C"', kind: "up", track: "Bass", tone: "E" }, "k")).toBe("A B C - Bass - E.mp3");
    expect(mixDownloadName({}, "abc")).toBe("abc.mp3");
  });
});
