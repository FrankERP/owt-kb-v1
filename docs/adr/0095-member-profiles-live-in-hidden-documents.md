# ADR-0095: Member profiles live in hidden documents; schedules name members by opaque id

**Date:** 2026-12-16 · **Status:** Accepted (R1 in PR #340, not released yet; the data steps and R2 follow the plan)

## Context

The production dataset is public (`aclMode: public`, Sanity Free plan). Before this change an untokened
query read every `teamMembers` document: names, emails, one password hash, availability, notes,
ministries, roles and activity, plus `solverConfig` (its rules name members) and four root-id
`setlistProposal` documents. A private dataset needs the Growth plan. Frank, 2026-12-16: «No puedo pagar
15 dólares al mes / Vamos a mover los datos / Prueba que la solución funcione, planea la "migración" y
luego ejecútala», then «Nombres, fotos y quién sirve también debe ser oculto», then, choosing between
hiding whole schedules and leaving them with nameless ids, «Códigos sin nombre». Sanity serves an `_id`
with a dot only to a tokened read; ADR-0050 and ADR-0081 already rely on that. The full plan, its
evidence and invariants are in `docs/superpowers/plans/2026-12-16-member-private-data.md`.

## Decision

- **Every field of a member moves to `memberPrivate.<id>`; `teamMembers` stays as a stub** (`_id`,
  `_type`, system fields, `privateSince`). The stub stays because 55 schedules, proposals and events hold
  strong references to it. Member ids are random, so the stub names nobody.
- **Readers pick the document by existence, never per field** (`priv()`, `memberFields()`,
  `privObject()` in `memberPrivateGroq.ts`). A `coalesce(profile.f, member.f)` would bring a stale public
  value back the moment a profile value is cleared.
- **The data revision is the profile's `_rev` once moved** (`priv("_rev")`, `MEMBER_DATA_DOC_ID`). Every
  guarded writer, readiness included, pins its op to the document that holds the data, through one helper
  (`memberPrivateWrite.ts`). A revision read before the move conflicts and takes the existing 409 path.
- **Photos are no longer Sanity assets.** An asset document is public and the CDN serves it to anyone, so
  a moved member's photo is a resized JPEG in `memberPhoto.<id>`, served by `/api/member-photo/<key>` with
  a URL signed by `MEMBER_PHOTO_URL_SECRET` (random key, version, expiry; no member id). The session
  carries the stable `/api/me/avatar` instead, because a session lives 7 days and a signed URL expires.
- **`solverConfig` moves to `solverConfig.rules`; the four legacy proposals to
  `setlistProposal.legacy.<id>`; new Kids pairs are created as `kidsPair.<uuid>`.** Every new document
  that carries member data has a dotted id; a source scan fails a root-id create outside an allow-list.
- **A missing token stops the app on Vercel.** The four tokened clients throw `MissingSanityTokenError`
  when their token is empty and `VERCEL_ENV` is production or preview, because an untokened read of a
  dotted id answers «no record» with no error and the app would show every member blank.
- **The move runs as a production route** (`POST /api/cron/member-private-migration`, driven by a
  `workflow_dispatch` workflow), with an in-dataset backup per member (`memberPrivateBackup.<id>`), dry
  runs first, groups instead of member ids (Actions logs are public), and `writecheck`/`selfcheck`
  proving the real read and write paths against Sanity before more than one member is sealed.
- **Two releases.** R1 reads both places and writes where the data lives; the data steps run between
  R1 and R2; R2 reads only the profile and removes the write modes of the route.

## Rejected

- **The Growth plan (a private dataset).** Frank declined the cost.
- **A second dataset.** On the Free plan it is public too.
- **Moving the schedules' seats into hidden documents.** Frank chose «Códigos sin nombre»; it would also
  touch every schedule reader and the public calendar feed.
- **Per-field fallback (`coalesce`).** Brings back cleared values (above).
- **Copying a member on demand at their first write.** It would move real members before the checks of
  the data steps; instead a not-moved member's photo upload is refused during R1 and every other write
  goes to `teamMembers` until the copy.
- **Keeping photos as assets and only hiding the reference.** The asset list and the CDN stay public.
- **A dataset export as the backup.** Workflow logs and artifacts are public; the backup lives in the
  dataset behind dotted ids, and Frank can export on his Mac.

## Consequences

- **Rollback rule** (also in CLAUDE.md): once any `memberPrivate` document exists, no deployment that
  reads the production dataset runs code below R1 until `restore` with `confirm: "all"` has run.
- Behaviour changes in R1: a Google sign-in now shows the uploaded photo when there is one; theme and
  notification preference writes for an unknown member answer 404; a not-moved member's photo upload is
  refused with «El cambio de foto está en pausa por mantenimiento» until the copy; while impersonating,
  the avatar shows the impersonated member; publish readiness asserts a moved member on its profile.
- Still public on purpose (disclosed in `/privacidad`): the stubs, the schedules with opaque ids, the
  song catalog, `team_notes` free text, and the original photo assets until `purge` runs with Frank's yes.
- `SANITY_API_READ_TOKEN` now has a wider blast radius: without it nobody can sign in (`docs/SECRETS.md`).
