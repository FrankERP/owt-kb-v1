# Review log — N-S1 native «Canciones» (create, edit and delete songs on the iPhone)

Artifact: `docs/superpowers/specs/2026-12-10-native-songs-design.md`.
Process: `.agents/skills/adversarial-plan-review/SKILL.md`, reviewers on Fable 5.2, one at a time, each
fresh, given only the brief and the cold packet (snapshot path + digest, evidence pointers, Frank's
requirement). Frank's standing rule (2026-12-05) waives asking before further rounds.

## Tier

**Critical**, derived from the ladder: the slice adds a second client (a 90-day bearer-token phone) to
the production song writer (`songSaveCommit.ts`), moves the song delete and the tag create into it, and
adds an irreversible delete door.

## Rounds

| Round | Digest (SHA-256, first 8) | Commit | Verdict | Streak |
|---|---|---|---|---|
| 1 | 1e76f043 | (pre-commit draft) | CHANGES_REQUIRED | 0 |
| 2 | 238b74dd | e8ef3b0d | APPROVED | 1 |
| 3 | 238b74dd | e8ef3b0d | CHANGES_REQUIRED | 0 |
| 4 | 332e013a | 914d5064 | APPROVED | 1 |
| 5 | 332e013a | 914d5064 | CHANGES_REQUIRED | 0 |
| 6 | d264ab61 | 3c90c1f0 | CHANGES_REQUIRED | 0 |
| 7 | 15974e74 | bbd36292 | APPROVED | 1 |
| 8 | 15974e74 | bbd36292 | APPROVED | 2 — done |

Rounds 3, 5 and 6 found a verified blocker after an approval, which reset the streak each time; the
churn cap's go-ahead is Frank's standing rule of 2026-12-05 («No me preguntes por más rondas, usa las
necesarias»).

## Blockers and dispositions

R1-B1 (fixed). «Nothing would change» was decided with the chat's `songChangeLines`, a human-readable
renderer that ignores a chart's tone, list order and duplicate rows (`app/mcp/songs/songChange.ts`, the
chart and `rowsDiff` blocks): a tone-only change would be answered 200 unwritten. Fix: a structural
comparison (`unchangedAgainstStored`) and the phone's handling of `unchanged: true`.

R1-B2 (fixed). A create carrying tutorials would lose them: `buildSongCreate` writes no `tutorials2`
(`songSaveCommit.ts`, `SongCreateDoc`). Fix: the create refuses a `tutorials` op; the phone hides the
section on «Nueva canción», as the web's create form.

R3-B1 (fixed). The unknown-outcome recovery was a two-way diff, so the form's old copy of a field
someone else changed meanwhile would be sent back. Fix: the same three-way rebase as `stale_revision`.

R3-B2 (fixed). The key menu named a non-existent `Transpose.note` list and dropped spellings the server
accepts and production uses (Gb, Db, C#…; `app/utils/transpose.ts` `NOTE_INDEX`). Fix: every spelling,
«Mayor / Menor», the stored key, and «Otro…» checked with the server's rule.

R5-B1 (fixed). BPM on a number pad could not hold the halves 13 production songs carry (`validBpm`
accepts decimals). Fix: a decimal pad, comma to point, a mirror of `validBpm`, an XCTest.

R6-B1 (fixed). The request bound said 1…7 edits (the number of op kinds) while one op per field needs
up to 12 (11 on a create). Fix: 1…12 / 1…11 and a full-form fixture.

## Non-blocking notes

Adopted before the final approval (reviewed by rounds 7–8): one fresh read on the delete door, the
`{error, code}` body of `deleteSong`, `takenSlug(…, exceptId)`, `created: undefined` as created, the
draft and rehearsal lines in the delete confirmation, `cleanEdits` moved to `app/utils/songEdits.ts`,
`bpm: null` vs absent, `tag-<slug>` with `createIfNotExists`, a 60-char tag cap and the collision 409,
the tags route wrapped, the 2 MB body cap and `set` caps, `catalog_changed` / `tag_invalid` /
`tag_taken` codes, the rebase repairing vanished charts, artists and tags, 404 handling, https-only
links shown on the phone, whitespace-only lyrics as empty, solfège roots refused in «Otro…», the
published read in `ensureTag`, the web changes listed in Rollout, the test pins (`routeMatcher`,
`typePinnedWriters`, the songs list route), the logging rule, Frank's acceptance steps.

Adopted after the final approval, un-reviewed: amendments A1–A12 in the spec (chiefly A1: 143 of 148
songs are referenced, so the editor read carries `usedBy` and the phone explains before offering a
delete).

Declined: none.
