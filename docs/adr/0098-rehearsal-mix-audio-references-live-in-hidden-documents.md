# ADR-0098: Rehearsal-mix audio references live in hidden documents

**Date:** 2026-12-24 · **Status:** Accepted

## Context

The production dataset is public (Sanity Free, ADR-0095). Every `post.rehearsalMixes[].audioFile`
(and the older `post.audioTracks[].audioFile`) is a reference anyone can follow with one untokened
GROQ query: `*[_type == "post"]{ title, rehearsalMixes[]{ track, "url": audioFile.asset->url } }`
lists every song's mixes with their CDN URLs. The session-gated routes (`/api/audio/...`,
`/api/app/v1/songs/.../mixes/...`) never mattered against that. The asset documents add the files'
original names, which carry the song and the instrument (`Amor - EG 1 UP.mp3`). About 4,800 files,
~40 GB; MultiTracks licenses the source to one site and three devices.

Moving the bytes off Sanity (Cloudflare R2, about US$0.55 a month, signed short-lived URLs) is the
only way to close the files themselves. Frank, 2026-12-24: «Dejémosla así, pero no expongamos los
links entonces», after being told that Sanity cannot hide its asset list on the Free plan.

## Decision

- **The file references move to `rehearsalMixAudio.<postId>`** (dotted, token-only;
  `sanity/schemas/rehearsalMixAudio.ts`): `mixes[]` holds the FULL items, `audioFile` and the
  uploaded file's real name (`filename`) included; `audioTracks[]` the same for the older field. The
  post keeps each item WITHOUT `audioFile`, so the player's rows, peaks and keys read as before.
- **Every audio read is a per-mix `coalesce`, hidden document first, post second**
  (`app/utils/mixAudioPrivate.ts`: `MIX_AUDIO_FILE`, `HIDDEN_MIX_AUDIO_KEYS`,
  `HIDDEN_AUDIO_TRACK_URLS`), on tokened clients only. The code ships before the data moves, and both
  shapes play, so no deploy is timed to the move; the app's `hasAudio` also counts the hidden keys.
  The installed apps ask only the server routes, so they need no build.
- **The ingest writes the hidden document and the post in one transaction**
  (`scripts/ingest-rehearsal-mixes.mjs`, `publicMixItems`/`mergeExistingMixes`) and uploads each new
  file as `mix.mp3`; the real name stays on the hidden item.
- **The asset documents lose their names**: the migration's `names` step sets `originalFilename` to
  `mix.mp3` on every asset a hidden document references, only once a hidden item kept that name
  (`title`/`description` are kept nowhere, so `plan` counts them instead of clearing them). Downloads
  are named from the song (`mixDownloadName`), not the asset.
- **`move` refuses a song whose files sit on an unkeyed or duplicated item** (`unsafeKeys`): such a
  file could not be found again on the hidden document. `plan` counts them (`unsafeSongs`).
- **The move is a production route** (`POST /api/cron/mix-audio-migration`, driven by
  `.github/workflows/mix-audio-migration.yml`), dry run unless `apply`, counts-only answers, one
  transaction per song with `ifRevisionID` on the post. The hidden documents are the backup: `restore`
  and `unnames` undo `move` and `names` from them alone.

## Rejected

- **Cloudflare R2.** Closes the files; costs money and an account. Frank chose free.
- **Hiding the whole post.** The song catalog is public on purpose (ADR-0095 Consequences, `/privacidad`),
  and every catalog reader would change.
- **A dot on the asset documents.** Sanity sets an asset's `_id` from the file's hash; it cannot be chosen.
- **Re-uploading to change the URLs.** The URL is the hash of the bytes: the same file gets the same URL.
- **A whole-array `coalesce`.** An ingest can add a render to a song that already moved; one side would hide the other.

## Consequences

- **Still public, said plainly:** the list of `sanity.fileAsset` documents, each with its CDN URL,
  size and upload time. After `names`, nothing in it says which song or instrument a file is, but
  anyone can still download every file in it, and a URL already copied keeps working. Only moving
  the bytes (R2, or the Growth plan's private dataset, which still serves files to anyone with the
  URL) changes that.
- A track added by hand in the Studio's `audioTracks`, or a Studio draft from before the move that is
  published later, puts a file back on the post, public, until `move` runs again (`plan` shows it).
- **Rollback rule:** once any song has moved, no deployment from before this ADR may serve
  production: its routes read only the post and would play nothing for the moved songs. `restore`
  first, then roll back.
