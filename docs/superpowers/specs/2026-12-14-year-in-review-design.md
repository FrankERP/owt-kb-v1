# Resumen del año («Tu año» y «El equipo en el año») — design

Date: 2026-12-14. Asked by Frank on 2026-12-13 ("una especie de wrapped"): both a team summary for
admins and one for each member. Mockups reviewed on 2026-12-14; his answer shapes this spec.

## What Frank chose (2026-12-14)
- **Each member's summary:** how many times they served, the songs they sang most, who they served
  with most, and their busiest month. **No** «dónde estuvo más» (seat breakdown) on the member card.
- **The team summary** stays as in the mockup: services, people, songs, the most-sung songs, who
  served where, services by month, and the app facts.
- **Frank sees it first.** Neither summary is visible to anyone else until he says so.

## Where the numbers come from
- One published read (`yearInReviewRead.ts`) of the year's `sunday_role`, `saturday_role` and
  `special_role` documents (`published != false`, dated in the year) and the weekend setlists.
- A service counts only when dated on or before today (CDMX). Role documents start on 2026-04-26,
  so services and people count from the first service; songs count all year, because weekend
  setlists go back to January. The team page says so in one line. From the first role of each day
  (Sunday, Saturday), a setlist counts only beside a published role, so a draft or deleted service adds
  no songs; the check runs in `yearInputFrom` on the published roles, so the read stays draft-gated.
- Counting rules live in `yearInReview.ts` (pure) and are pinned by
  `app/utils/__tests__/yearInReview.test.ts`.
- The team's «La app» card reuses `readMemberActivity` (MA1/MA2); no new private read and no writer.

## Release gate
- Two rollout features in `app/utils/rollout.ts`: `yearInReviewTeam` and `yearInReviewMember`, both
  at stage `superAdmin`. The pages call `rolloutAllows` on the server and answer 404 otherwise.
- Frank previews every member's card from `/admin/resumen` («Ver a cada persona»).
- Opening is a one-line PR when Frank asks: team → `admins`, members → `all`.
- 2026-12-15, Frank: «Que el resumen sea solo para los admins por ahora y dejemos lo de por miembro por
  ahora, pero sigamos juntando las estadísticas». `yearInReviewTeam` → `admins`; `yearInReviewMember`
  stays at `superAdmin`, and «Ver a cada persona» on the team page with it (the server sends an admin no
  member years). Nothing stops collecting: the summary is computed from the services and «Actividad»'s
  records, which keep being written. For worship, `admins` = an `admin` in Alabanza (`stageAllows`).
- Rejected: a Sanity toggle Frank flips himself. It would add a production writer and a settings
  surface for a once-a-year switch; the rollout registry already exists for exactly this.

## Not in this cut
- The native Android screens, and each member's own year on the iPhone. The iPhone's team summary
  was built 2026-12-15 (Frank: «que esté también en iOS»): `GET /api/app/v1/admin/year-summary`, an
  Admin row «Resumen del año», words built on the server, digests instead of ids.
- Sharing an image. «Compartir mi año» shares text (Web Share, clipboard fallback).
