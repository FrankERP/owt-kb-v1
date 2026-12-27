# ADR-0107: The keys a song was played in open from their own button

**Date:** 2026-12-27 · **Status:** Accepted

## Context

A lead choosing the key of a song saw «Antes» and up to four keys, with no idea how often each was used or
when they last led it themselves. Frank, 2026-12-27: «Puede ser un botón que les muestre insights. Creo que les
serviría saber, los tonos que se han tocado anteriormente y cuántas veces cada uno, Si ellos ya la han dirigido
antes, que les diga en qué tono on tonos la han dirigido y con quién la dirigieron esa ocasión». Of three designs
he chose the first: «Creo que mi favorita fue la A».

The data has two ages. Setlists keep each song's key since 2022. Who led is a service's `Lead[]`, and services exist
only since April 2026. A service stores its Lead seat (usually two people), not who led each song, except on a
worship night, whose rows name their leaders.

## Decision

- A button on each song of the lead's proposal, «Ver tonos · 29 veces», opens a sheet; a song never played says «Aún
  no se toca aquí» instead. It is the same on the web, the iPhone, the iPad and Android.
- The sheet lists every key with its count, tags the latest run («las últimas 3») or the original, and marks the key
  the song goes in. A tap sets it and the sheet stays, so two can be compared. The key's own menu does not change.
- «Cuando dirigiste tú» and each co-lead's section give the key, the day and who else led. Leading means being in
  that day's Lead seat; on a worship night, being named on that song.
- What is not known is said. `known` counts the plays that say who led, and the sheet gives the number whenever they are not
  all of them («lo sabemos en 5 de las 29 veces»). An empty section never claims the person has not led the song.
- One helper counts (`songKeyHistoriesFor`) behind two doors, one for the web and one for the apps. The answer holds
  names, never member ids, and only for someone who leads that published service.
- The words live in `songKeyHistoryCopy` and reach the apps through `native/contract/song-key-history.json`.

## Rejected

- **Inside the key menu.** One control fewer, but the menu would grow a second job, and the button says there is
  something to look at before anyone opens it.
- **One suggested key on the row.** Fastest to use, but it decides for the lead from data that starts in April 2026.
- **Counting on each device.** Three counts of enharmonic keys, duplicate setlists and draft services that would drift.
- **Treating a play without leaders as one the reader did not lead.** It is wrong for most plays before April 2026.

## Consequences

- The older «Antes» line stays as the fallback while the history is read or when it fails, so the editor never waits.
- «Editar setlist» in the admin keeps «Antes»: it has no reader who leads.
- Filling in who led older services would improve the sheet with no code change.
