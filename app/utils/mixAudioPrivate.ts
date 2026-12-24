// Where a rehearsal mix's audio file is read from (ADR-0097).
//
// The production dataset is public (Sanity Free), so a file reference on the `post` handed anyone
// the song ↔ audio-URL link with one untokened GROQ query. The references now live in the hidden
// `rehearsalMixAudio.<postId>` document; the post keeps each mix's metadata (the player's rows)
// without `audioFile`. Only tokened server reads can see the hidden document.
//
// WHY EVERY READ IS A `coalesce` (hidden first, post second): the code ships BEFORE the data moves,
// and the move runs one song at a time (`mixAudioMigration.ts`). Until a song moves its audio is
// still on the post; after, only on the hidden document. Both shapes play, so no deploy has to be
// timed to the move. The fallback can go once `verify` reports no audio left on any post.
//
// WHY PER-MIX (`[_key == $key]`) AND NOT THE WHOLE ARRAY: an ingest can add a render to a song that
// already moved; a whole-array coalesce would hide whichever side was not first.

export const MIX_AUDIO_PREFIX = "rehearsalMixAudio.";
export const MIX_AUDIO_TYPE = "rehearsalMixAudio";

export const mixAudioDocId = (postId: string): string => `${MIX_AUDIO_PREFIX}${postId}`;

/** GROQ, evaluated inside a post's projection: that song's hidden document. */
const HIDDEN = `*[_id == "${MIX_AUDIO_PREFIX}" + ^._id][0]`;

/**
 * GROQ, inside a post's projection, with a `$key` parameter: the `file` object of that mix, from the
 * hidden document first and the post second. Dereference it with `.asset->url`.
 */
export const MIX_AUDIO_FILE = `coalesce(${HIDDEN}.mixes[_key == $key][0].audioFile, rehearsalMixes[_key == $key][0].audioFile)`;

/** GROQ, inside a post's projection: the keys of the mixes whose audio is in the hidden document. */
export const HIDDEN_MIX_AUDIO_KEYS = `${HIDDEN}.mixes[defined(audioFile.asset)]._key`;

/** GROQ, inside a post's projection: the older `audioTracks`, URL per `_key`, from the hidden document. */
export const HIDDEN_AUDIO_TRACK_URLS = `${HIDDEN}.audioTracks[defined(audioFile.asset)]{ _key, "audioFileURL": audioFile.asset->url }`;

type TrackRow = { _key?: string | null; audioFileURL?: string | null } & Record<string, unknown>;

/**
 * The older `audioTracks` as the pages show them: the post's rows, each with its URL from the hidden
 * document when the post's own reference is gone. A row with no URL either way is dropped, as before
 * (a track nobody can play is not a track).
 */
export function mergeAudioTrackUrls<T extends TrackRow>(
  rows: Array<T | null> | null | undefined,
  hidden: Array<{ _key?: string | null; audioFileURL?: string | null } | null> | null | undefined,
): T[] {
  const byKey = new Map<string, string>();
  for (const h of hidden ?? []) if (h?._key && typeof h.audioFileURL === "string") byKey.set(h._key, h.audioFileURL);
  const out: T[] = [];
  for (const r of rows ?? []) {
    if (!r) continue;
    const url = (typeof r.audioFileURL === "string" && r.audioFileURL) || (r._key ? byKey.get(r._key) : undefined);
    if (url) out.push({ ...r, audioFileURL: url });
  }
  return out;
}

/**
 * The name a downloaded mix is saved under. Built from the song, never from the uploaded file's name:
 * the asset documents stay public, so their `originalFilename` is cleared by the migration's `names`
 * step and cannot be the source.
 */
export function mixDownloadName(m: { title?: string | null; track?: string | null; kind?: string | null; tone?: string | null }, fallback: string): string {
  const clean = (s: string | null | undefined) => String(s ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  const parts = [clean(m.title), m.kind === "full" ? "Banda completa" : clean(m.track), clean(m.tone)].filter(Boolean);
  return parts.length ? `${parts.join(" - ")}.mp3` : `${fallback}.mp3`;
}
