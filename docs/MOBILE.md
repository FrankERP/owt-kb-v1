# Mobile apps (iOS + Android) — setup & handoff

This repo ships native iOS/Android apps via **Capacitor**, wrapping the existing Next.js app.
Full strategy: `~/.claude/plans/merry-cuddling-crayon.md`. This doc is the operational runbook.

> **Approach (2026-11-20):** native apps — SwiftUI for iPhone, iPad and Mac, Kotlin/Compose for
> Android — over a server API (`/api/app/v1/*`), with the whole app, admin included, in v1. They
> replace the Capacitor phases below; the Capacitor wrap stays as it is until the native apps reach
> parity. Plan: Frank's «apps nativas» doc; sign-in: [ADR-0091](adr/0091-native-apps-sign-in-through-their-own-first-party-oauth-door.md).
>
> **Superseded plan (kept for the wrap):** Capacitor wrap, one codebase. Phase 1: online-only wrap →
> TestFlight / Play internal testing. Phase 2: offline bundled SPA + bearer-token auth. Phase 3:
> push notifications, native camera, add-to-calendar.

---

## Native apps — sign-in (Fase 0, slice A1; ADR-0091)

**What exists on the server.** A first-party OAuth 2.0 authorization-code + PKCE door for two public
clients, `backstage-ios` (iPhone, iPad, Mac) and `backstage-android`:

| Step | Route | Notes |
| --- | --- | --- |
| Confirm | `GET /app/authorize` (session page) | `response_type=code`, `client_id`, `redirect_uri`, `code_challenge` (S256), `state` (16–256 visible ASCII). No `scope`, no `resource`. Shows «Entrar a la app» / «Cancelar». |
| Tap | `POST /app/authorize/submit` | Same-origin only; 303 to the redirect with `code`, `state`, `iss` (or `error=access_denied`). |
| Exchange / refresh | `POST /api/app/v1/auth/token` | Form body. `authorization_code` (code, redirect_uri, client_id, code_verifier) or `refresh_token` (refresh_token, client_id). Answers `access_token` (1 h), `refresh_token` (90 d, rotates on every use), `expires_in`. |
| Sign out | `POST /api/app/v1/auth/revoke` | Form `token` (the refresh token) + `client_id`. 200 always, 503 only if the revocation write failed. |
| Who am I | `GET /api/app/v1/me` | `Authorization: Bearer <access_token>`. |
| Upcoming services | `GET /api/app/v1/services` | Bearer; worship members only (403 otherwise). The home screen's «Próximos servicios»: today (CDMX) through +95 days, team, setlist, your own seats by member id. |
| Song library | `GET /api/app/v1/songs`, `GET /api/app/v1/songs/[slug]`, `GET /api/app/v1/songs/[slug]/mixes/[key]` | Bearer; worship members only. The Biblioteca (the whole catalogue), one song with its lyric, chord charts, links and rehearsal mixes, and the address of one mix's audio, asked for at play time. Play history comes in a later slice. |
| Propose a setlist (W1) | `GET /api/app/v1/proposals/[roleId]`, `POST /api/app/v1/proposals`, `GET /api/app/v1/songs/previous-keys?ids=…` | Bearer; worship members only. The editor's read (404 unless you lead the published service): the role, the `observed` revision of the ONE shared proposal it shows, its songs in the save body's spelling with «Tonos anteriores», contributors and messages by name with `mine` (no member ids), and the service conversation. The save is the web's body (`{ roleId, observed, songs, leadNotes, teamNotes, pastorMessage, status }`) through the web's one writer, after a fresh access read; its answer passes through except a success's thread, which goes out like the read's (name and `mine`, no member ids; `null` when the read-back failed); any throw answers 503. «Tonos anteriores» for up to 50 songs. `GET /api/app/v1/services` says per service `canPropose` (your id in its raw `Lead[]`) and `proposalStatus`. ADR-0091 addendum. |
| Write in a saved proposal's conversation (W1b) | `POST /api/app/v1/proposal-messages/[proposalId]` | Bearer; worship members only, a fresh access read first. `{ body }` through the web's one lead-thread writer (`proposalMessageCommit.ts`): the caller must lead the published service and the service day must not have passed (`thread_closed`). Answers `{ messages, rev, observedRev }`, messages by name with `mine` (no member ids, `null` when the read-back failed). The app follows `rev` only when `observedRev` is the revision it holds. A `draft` proposal's message notifies nobody; `pending`/`changes_requested` queue the admins' debounced email; `approved` pushes the admins (the web's rules). |
| Review proposals (admin, A-W1) | `GET /api/app/v1/admin/proposals`, `PATCH /api/app/v1/admin/proposals/[proposalId]`, `POST /api/app/v1/admin/proposal-messages/[proposalId]` | Bearer; an active admin or super-admin (a manager who is not a content-editor, the web's rule, no ministry check). The list: the queue (`pending`, `changes_requested`) whatever its date plus everything else from today on (CDMX), through `/admin`'s projection, people by name, messages with `mine`, `threadOpen`. With `?month=YYYY-MM` the same door answers one month of the history instead (2026-12-01): only `approved` proposals dated before today, newest first, in the same shape; a malformed month is a 400 before any read. «Aprobadas» shows them under «Anteriores», the current month and the one before on arrival, then one more month per «Ver <mes>» tap (one read at a time, back to 2025-01; only the read begun last lands, `ApprovedHistory.Read`). The history starts over on every pull-to-refresh and whenever «Aprobadas» is shown on a later CDMX day than it was read for, so a service never falls between the live list (today on) and the history (before the day it was read); a read cut short by leaving the filter shows no error and the arrival carries on next time; a past proposal opens read-only (`ProposalReviewState(archived: true)`: no decision, no message), because its service already happened. The decision is the web's body `{ action, rev, adminNotes }`, only `approve`, `request_changes` or `reopen`, through `reviewProposal` after a fresh access read; it answers `{ status, idempotent, pastorMessage }`. The message is `{ body }` through `postAdminProposalMessage`; it answers `{ messages, rev, observedRev }`. A refusal from either is `{ error, conflict, details?: { issues } }`. **The app never adopts a message's `rev`**: the held revision comes only from the list, and a list read that changes the songs, notes or status under an open proposal holds every decision until the admin taps «Ya la revisé». Approving shows the songs and asks first. The conversation on both screens (the lead's and the admin's) works as a messaging app (`MessageOutbox`, `ConversationThread`): a sent message is in the chat at once with «Enviando…» then «Enviado», sends go one at a time and the composer never locks; the text is sent trimmed, as the server stores it, so the thread's copy is recognised; a lost answer is never resent before the thread is read again (a message has no idempotency): two reads a few seconds apart must both miss it before «Reintentar» is offered. |
| Publish / unpublish (admin, A-W3) | `GET /api/app/v1/admin/publication/[roleId]`, `POST …/publish`, `POST …/unpublish` | Bearer; an active admin or super-admin (the web's rule), re-read fresh on every call. The read answers one service's header, team by seat (names only), setlist state, `state`, the role `rev`, the verdict (`ready`, `canPublish`, `canOverride`, `canUnpublish`, `workflow`/`hard`/`refusals` as `{code, label}`) and `assignees`, all from ONE readiness snapshot; a failed roles source is 503, never «no existe». The writes take `{rev}` (publish adds `acknowledgedBlockers` for «Publicar de todos modos») and go through the web's writers (`publishReady`, `unpublishRoles`), unchanged: the same refusals, the same notices. The app never resends a write; a lost answer or a 503 is settled by one read. Spec `docs/superpowers/specs/2026-11-30-native-publish-design.md`; ADR-0091 addendum 2026-11-30. |
| Edit the team (admin, A-W4) | `POST /api/app/v1/admin/team-edits/[roleId]/check`, `POST …/save` | Bearer; an active admin or super-admin (the web's rule), re-read fresh on every call; a super-admin's member read spans every ministry, an admin's worship only (the LIVE role). «Editar equipo» on a service's page (published or a draft) and under «Próximo servicio» on Inicio, only for today or later (CDMX). The team shows as the service card draws it (2026-12 redesign): faces in Voces, Banda and Cabina, «n de m» per voice row, «Entra» on whoever the landed change brings in (its `diff`), «No disponible» in amber, an empty instrument as a dashed «Añadir». Add a person to a row (the picker groups the row's candidates into «Pueden», «Con aviso» and «No se puede», each in the planner's order, with a name search and «veces este mes»; a seat clash cannot be picked, and a solver rule asks «¿Asignar de todos modos?» in its own sheet); a tap on a face opens that person: «Cambiar por otra persona» (out and in, one check), «Intercambiar lugar con» anyone in another row, or «Quitar». What would be saved and the warnings sit by «Guardar» at the bottom. Every change sends the whole list to the check, and the chat card's server editor judges it on the stored month; only the newest answer lands (meanwhile the tapped change shows at once over the last clean board, marked «Revisando…», A7), a refused edit is dropped with the phone's own words (D10), and a rule on the last edit asks before forcing. «Guardar» sends the landed answer's `changes` as they came (signed, with their waivers) through `/admin`'s writer, with its notices; a lost answer is «No sabemos si se guardó» with «Guardar de nuevo», which sends the SAME body. No header edits (the check door refuses them and the phone never builds one; the save door takes only a change a check signed, one service, `unit: [roleId]`), no moves between services, no new instrument row («Para agregar otro instrumento, usa la web»). Spec `docs/superpowers/specs/2026-12-02-native-team-edit-design.md`. |
| Edit the setlist (admin, A-W5) | `GET /api/app/v1/admin/setlists/[roleId]`, `PUT …` | Bearer; an active admin or super-admin (the web's rule), re-read fresh on every call. «Editar setlist» on a service's page (published or a draft) and under «Próximo servicio» on Inicio, only for today or later (CDMX): add songs from the Biblioteca (one that is already listed cannot be picked again), remove, reorder by dragging, set the key, link medleys and, on a «Noche de alabanza», pick each song's one or two leaders from its Lead. Every edit is local; «Guardar» asks first, listing what changes and whether the team is notified («Se avisará al equipo» / a draft notifies nobody), and saves the whole list through `/admin`'s writer (`saveSetlist`) with its notices. A target the web refuses to edit (a duplicate, a Studio draft, invalid content) is read-only with a line sending the admin to the web. A leader who left Lead («Ya no está en Lead») or a key over 24 characters blocks «Guardar» until fixed. A lost answer is settled by one read: the stored list equal to the sent one is «Guardado»; an unchanged setlist is «Todavía no aparece guardado» with «Guardar de nuevo», which sends the SAME body; anything else means someone else saved first. Spec `docs/superpowers/specs/2026-12-03-native-setlist-edit-design.md`. |
| Generate a month (admin, A-M1) | `POST /api/app/v1/admin/month-plans`, `POST …/apply` | Bearer; an active admin or super-admin (the web's rule), re-read fresh on every call; a super-admin plans with every ministry's members, an admin with worship's. «Generar mes» at the top of the Admin tab: pick the first month (this one to +3) and 1 or 2 months, leave out weekends, add specials (up to 10), then «Generar» runs solver v3 on the server through the chat's own `solve_month` (10–50 s; the phone waits 75 s). The proposal reads as Inicio's cards, grouped by month, with «Sin cubrir» seats, the services that will not be created dimmed, and folded «No se planearon», «No disponibles», «Equidad» and «Detalles del solver». «Crear N borradores» asks first, then runs `apply_schedule` (records, then drafts, never published, nobody notified), continuing a «pendiente» answer by itself up to three calls; each card shows its status as it lands. A lost answer repeats with the same proposal (safe by receipt). Changed rules or services since the solve end in «Generar de nuevo». The phone shows only its own lines and the web's, never the chat's text. Spec `docs/superpowers/specs/2026-12-04-native-generate-month-design.md`. **Editar la propuesta (A-M2):** before «Crear», each card that will be created has «Editar», which opens «Editar equipo»'s sheet on that service of the proposal (`POST …/month-plans/edits/check` and `…/save`): add, remove or swap people, judged by the chat card's proposal editor; a rule break asks «¿Asignar de todos modos?». A save makes a new version of the proposal (nobody is notified; nothing is created yet): its cards replace the plan's, «Sin cubrir» is recomputed from the solve's, the solver's panels say «Antes de tus cambios», and «Crear» sends the forced seats («Se asignó de todos modos») on every call. A save whose answer was lost is «Guardar de nuevo» (the same body); closing the sheet keeps it as «Confirmar cambio», which «Crear» waits behind. A version edited elsewhere, started or expired ends in «Generar de nuevo». Spec `docs/superpowers/specs/2026-12-05-native-edit-month-proposal-design.md`. |
| Edit a saved month (admin, A-M3) | `POST /api/app/v1/admin/month-edits/check`, `…/month-edits/save`, `…/month-services`, `…/month-swaps`, `…/month-deletes/check`, `…/month-deletes/delete`, `GET …/fairness`, `POST …/fairness/register` | Bearer; an active admin or super-admin (the web's rule), re-read fresh on every call; a super-admin's member read spans every ministry, an admin's worship only. «Editar mes» on the Admin tab, under «Generar mes»: this month to +3, the web's stored-mode month editor read three ways over ONE draft. «Servicios» lists the month's services as cards (faces, «Sin cubrir · N», «Con cambios», warnings; past services folded and read-only) and each opens its page (the team as «Editar equipo» draws it, a date strip, name and time for a special, «Cuenta para equidad», «+ Lugar»). «Lugares» reads the month by row (Lead, BGV, Coro, each instrument and FOH role) with «Copiar a todo el mes». «Personas» is the participation sidebar (Voces / Banda y cabina, «Incluir especiales», «Sin participar») and the «Equidad» sheet with «Registrar elegibilidad». A tap on a face offers «Cambiar por otra persona», «Llevar a otro servicio» (where that person could go, `targets`), «Intercambiar lugar con» and «Quitar»; a rule asks «… de todos modos». Every step sends the whole list to the month check (the board draws it at once, «Revisando…»); one bar holds the warnings, «Deshacer», «Descartar» and «Guardar N servicios», whose confirmation lists every line and who gets mail. A date move that breaks a rule with someone already serving there asks «Mover de todos modos» (its findings confirmed). A save whose answer was lost keeps the same body («Guardar de nuevo»); a part saved and a part not drops the rest and re-reads the month. «Nuevo servicio», «Intercambiar» (whole team or one section, between two dates), «Limpiar mes» (hold for 1 s), «Registrar elegibilidad» and «Mover a otro mes» write at once and are offered only with an empty draft. Spec `docs/superpowers/specs/2026-12-05-native-edit-month-design.md`, screens `…-ux.md`. |
| Planner rules (admin, A-M4) | `GET /api/app/v1/admin/rules`, `POST …/rules/check`, `POST …/rules/save` | Bearer; an active admin or super-admin (the web panel's rule), re-read fresh on every call. «Reglas del planeador» on the Admin tab (after «Editar mes») and «Ver reglas» in «Generar mes». R1: «Atención» (the server's warnings, each opening what it names), «Quién puede» (the three lists), «Por persona» (cards with the server's chips), «No coinciden», «Cada semana», a person search and «Con cambios»; «···» shows the solver's notation or reloads. R2 ticks people in or out of a list («Todos», «Ninguno», the Tipo warning with «Quitar de la lista», «No aparecen aquí»). A person's sheet edits «Nunca le toca», «Veces al mes», «Semanas libres», «Mes por medio», «Fuera del balance total» (a «Holgura» can only be removed) and «Quitar todas las reglas»; pairs and groups have their own sheets. Every «Listo» puts per-clause keys in a draft and checks the whole draft (the chat's ops, derived against the rules as read); the bar shows the server's first line, refusals with «Deshacer ese cambio», «Revisar y guardar» (shut while any change is listed as «No se puede aplicar», until «Quitar»). «Guardar reglas» lists the server's lines, notices and existing problems, then saves exactly what it showed. If the rules changed underneath, the draft is replayed on the new ones and checked again; a lost save answer is settled by «Comprobar». Spec `docs/superpowers/specs/2026-12-08-native-rules-design.md`, screens `…-ux.md`. |
| Availability (admin, A-M5) | `GET /api/app/v1/admin/availability`, `POST …/availability/apply`, `POST …/availability/keep`, `POST …/availability/sweep` | Bearer; an active admin or super-admin (the web tab's rule), re-read fresh on every call; a super-admin reads every ministry's members, an admin worship's. «Disponibilidad» on the Admin tab (after «Reglas del planeador»): one read, three lenses. «Conflictos» lists each person assigned on a day they marked, with the solver's proposal («Aplicar», one tap), «Elegir otro» (the other options), «Mantener así», and when nobody passes the rules the fallbacks, which confirm the rules they break before «Aplicar de todos modos»; below, «Se queda así» («Deshacer») and the last applied changes. «Fechas» shows the next 14 services with their team and who marked the day; «Personas» each person's marked days. «Abrir el servicio» opens «Editar equipo» (A-W4) as a sheet. «···» holds «Revisar ahora» (the sweep) and the legend. One write at a time; each sends exactly the option drawn, then the screen rereads. A lost answer shows «No sabemos si se guardó» with «Comprobar», which settles only on a reread that could judge. A failed refresh keeps the screen and turns every write off. Spec `docs/superpowers/specs/2026-12-08-native-availability-design.md`, screens `…-ux.md`. |
| My availability (any member, M-D1) | `GET /api/app/v1/me/availability`, `POST …` | Bearer; any active member (`needs: "self"`), access re-read fresh before every save. «Mi disponibilidad» opens from a row on Inicio («Los días que no puedes servir», with how many are marked) and from the profile sheet; the admin's entry is now «Disponibilidad del equipo». Two lenses: «Calendario» (this month to 12 months ahead, the service dots in the day's colours, past days dimmed, a legend «Qué significa cada marca») and «Lista» (the marked days grouped into runs, «Días anteriores» folded). A tap opens the day's sheet («No puedo este día», «Razón», «Quitar esta fecha», «Varios días seguidos»); sliding only scrolls (Frank 2026-12-08: a hold-and-drag that marked days marked them by accident, so it was removed). «Marcar fechas» marks one date or a range from a start date to an end date (Frank 2026-12-08), and «Repetir…» marks one weekday every week, 2 weeks or 4 weeks from a date, and «Quitar serie» undoes one. Every change is local, with «Deshacer»; the bar shows «N cambios sin guardar» with «Guardar», and «···» holds «Descartar cambios»; leaving with changes asks («Guardar y salir», «Descartar cambios», «Seguir editando»); unsaved changes, and the lock below, do not survive closing the app. A save sends only the changed days, never the arrays; days changed meanwhile on another device are kept (the server applies the changes on a fresh read) and named («Además cambiaron N días desde otro lugar»). A lost answer locks the same body for 90 s and repeats it once by itself; until a read after that settles it, only that body can go. Spec `docs/superpowers/specs/2026-12-08-native-my-availability-design.md`, screens `…-ux.md`. |
| Notifications (N-P1) | `POST`/`DELETE /api/app/v1/me/push-device`, `POST /api/app/v1/me/push-test` | Bearer; any active member. Firebase Messaging 13.3.0 (SPM), started by `AppDelegate.swift` only when `GoogleService-Info.plist` is bundled and no XCTest hosts the app; swizzling off, the APNs token handed over by hand. `PushRegistrar` asks permission only on «Activar» (Inicio's «Activa las notificaciones» row, for worship people only, «Ahora no» hides it 30 days; the profile's «Activar notificaciones»), registers through one gate (signed in, allowed, no pending token delete), fetches the FCM token itself and posts it at every sign-in, on a new token and on becoming active when the last post is older than a day. Every session end runs the same steps: the server DELETE with the still-usable session («Cerrar sesión» only), APNs unregister, FCM token delete (kept pending offline, which blocks registering), forget. The profile shows «Notificaciones apagadas» + «Abrir Ajustes» when refused, «Probar notificación» with the server's reason when allowed. A tap's `path` goes through `PushRoute` (`/admin`, `/admin?panel=disponibilidad`, `/me/propose/{id}`, `/?service={id}`, else Inicio), held until signed in with the services settled; a screen holding unsaved work is never replaced. Release signing lives in `Support/ReleaseSigning.xcconfig` (the app target only; `ios-testflight.yml` overwrites it). Delivery is Production only. Spec `docs/superpowers/specs/2026-12-09-native-push-design.md`. |
| Tu perfil (N-PF1) | `GET /api/app/v1/me/settings`; `POST …/me/profile`, `…/password`, `…/photo`, `…/email-prefs`, `…/theme`, `…/calendar-feed`, `…/app-sessions/{grantId}/revoke`; `GET …/me/calendar.ics` | Bearer; any active member (`needs: "self"`). The avatar's sheet holds what the web's `/me` and `/me/ajustes` hold: a header with the face and «Cambiar foto» (your photos or the front camera; cropped square, ≤ 1024 px JPEG q 0.85, so HEIC never leaves the phone), «Perfil» (Alias, Correo, Ministerios), «Mi disponibilidad», «Notificaciones» (the push rows, then «Correos»: the web's switches for the person's role, optimistic, back on failure), «Calendario» (worship: Todos / Solo los míos, Apple Calendar subscribes with `webcal://`, Google Calendar, Copiar enlace, «Descargar mis servicios (.ics)» through the share sheet, «¿Cómo funciona?», «Generar un enlace nuevo» behind a confirmation, the dev warning on preview), «Apariencia» (Tema Dispositivo/Oscuro/Claro, the person's own value shared with the web, applied at the root and on the windows and cached for launch; Tamaño de texto Automático/Normal/Grande/Más grande/Máximo, device-local, as Dynamic Type `.large`…`.xxxLarge`), «Seguridad» (Contraseña; «Dispositivos conectados» with «Desde el …· último uso el …», «Cerrar sesión ahí» for the others, this iPhone marked «En uso») and «Cerrar sesión». Changing the email or the password needs a sign-in in the last 10 minutes: the sheet offers «Volver a entrar» (the same visible-tap page, ephemeral) and keeps what was typed except the passwords; the re-entry never leaves the screen, adopts only the same person and revokes the old session (or the other person's). Theme and text size are cleared on «Cerrar sesión». Spec `docs/superpowers/specs/2026-12-10-native-profile-design.md`. |
| Canciones (N-S1) | `GET /api/app/v1/admin/songs/catalog`, `GET`/`PATCH`/`DELETE …/admin/songs/{songId}`, `POST …/admin/songs`, `POST …/admin/songs/tags` | Bearer; a manager (super-admin, admin, content-editor; `needs: "manager"`, access re-read fresh), the delete admin and super-admin only. In the Biblioteca: «+» opens «Nueva canción», «Editar» beside a song page's X opens the same editor, filled. The editor, in the web's order: Título; Artistas (chips, «Agregar artista» with search and «+ Crear»; the old free-text artist as a hint); Tono (every spelling in Mayor/Menor, the stored odd key, «Sin tono», «Otro…» checked like the server, solfège refused) · BPM (decimal, a comma is a point) · Compás (menu + «Otro…»); Letra (a text view with no autocorrection and a bar: Intro, Verso, Pre-Coro, Coro, Puente, Outro, **B**, *I*, «Vista previa»; read-only when the lyric has Studio-only formatting); Acordes (a monospaced editor per chart, «Quitar acorde»); Tutoriales (edit only) and Links; the two URLs; Etiquetas (search, chips, «+ Crear «x»»); «Eliminar canción» (disabled with «Está en N servicios o propuestas» when referenced). «Guardar» sends one whole value per field the person changed under the song's revision; someone else's change re-reads and rebases (untouched fields take the new value, fields both changed are listed), a lost answer does the same and closes when it had landed. The create's key is minted per form, so «Crear» again never duplicates. Every reader gets «Filtros» beside the search (Tipo, Temas, Artista, Tonalidad; «Sin letra» for managers), and a manager's lede reads «N canciones · M artistas · K sin letra». Spec `docs/superpowers/specs/2026-12-10-native-songs-design.md`. |
| Copiar la banda y Datos de servicios (N-SV1) | `GET /api/app/v1/admin/band-copy/{roleId}`, `POST …/admin/band-copy`, `GET …/admin/service-integrity` | Bearer; admin or super-admin (`needs: "manager"` then `freshAdminAccess`, a content-editor refused). On a service's page today or later (published or draft, and under Inicio's «Próximo servicio»), «Copiar la banda» opens one sheet: «Llevar a otro día» (this service's band onto another, today to +95 days) or «Traer de otro día» (another's band onto this one, five weeks back included). Each row shows that day's band; a row says why it cannot be chosen (no band to copy, someone who no longer exists, a past day, «Ya tiene esta banda»). A confirmation names what the day loses and whether people are notified; a lost answer re-reads once and reports whether the copy landed, never re-sending. The Admin tab gains «Datos de servicios»: the web's «Integridad de datos» plus each service's integrity problems, the web's words, ids with «Copiar ids»; «Todo en orden» only when every read landed and nothing is listed. Participaciones and Equidad were already in «Editar mes». Spec `docs/superpowers/specs/2026-12-10-native-services-extras-design.md`. |
| Actividad (N-A1) | `GET /api/app/v1/admin/activity` | Bearer; admin or super-admin (`needs: "manager"` then `freshAdminAccess`, a content-editor refused). The seventh Admin entry: the web tab's «N activos esta semana · N este mes · N sin entrar», Todos / Activos / Inactivos, one row per person (photo, name, «Hoy 9:14» / «Ayer» / «Hace N días», accesses, Activo / Reciente / Inactivo / Sin actividad by calendar day); a row opens «Última visita en la web», «Último inicio de sesión», «Último uso de la app» and the sign-in history (4, then «Ver los N»). App use counts as activity on both apps (from the app grants, to the hour). Read only; pull to refresh; a failed read is its own state, never «Sin actividad» for everyone. Spec `docs/superpowers/specs/2026-12-10-native-activity-design.md`. |
| Personas (N-PE1) | `GET`/`POST /api/app/v1/admin/people`, `PATCH`/`DELETE …/people/{token}`, `PATCH …/{token}/access`, `POST …/{token}/password`, `POST …/{token}/photo`, `POST …/{token}/app-sessions/revoke` | Bearer; super-admin only (`needs: "super-admin"` then `freshSuperAdmin`). The eighth Admin entry, shown only to a super-admin: the web's `/super-admin` «Personas». Alabanza / Todos / Oasis Kids / Jóvenes, a search that ignores accents (name, alias, email), «Filtros» (Tipo, Rol, Orden), letter sections, one row per person (photo, the alias or name with the full name beside it, the Tipos and instruments, the role word or «Sin acceso» in red, a green dot with a password and a grey one for Google/Microsoft only, with a legend). A row opens the person: «Editar» (the web form: name, alias, email, role, Tipo, instruments, «Canta y toca a la vez», ministries, management and the Jóvenes level and groups, email switches), «Contraseña», «Cambiar foto» (the profile's picker), «Cerrar sesiones de la app» (asks first), «Deshabilitar acceso» (asks first, in the web's words) / «Habilitar acceso», «Eliminar» (with the web's «tiene servicios» answer). «Agregar» opens the same form. The phone sends only what changed. Anything that grants, removes or moves access (create, email, role, ministries, management, password, access, delete) needs a sign-in in the last 10 minutes («Volver a entrar», what was typed kept). «Ver como este miembro» stays on the web. The list stays in memory only (it carries emails). Spec `docs/superpowers/specs/2026-12-10-native-people-design.md`. |
| Jóvenes (J1) | `GET /api/app/v1/jovenes`, `PATCH /api/app/v1/jovenes/meetings/{token}/parts/{part}` | Bearer; a Jóvenes member or super-admin (`needs: {ministry: "jovenes", as: "member"}`), then the `jovenesEvents` rollout. A «Jóvenes» tab for whoever the web lets in (a person in Jóvenes and not in Alabanza gets it instead of Inicio; Kids-only keeps Inicio): the web's `/jovenes` (the title, the lede, «Disponibilidad», «Planear» for planners (native since J2a), «Próxima reunión» open with its team, program and notes, «Te toca», «Lo que sigue», «Ver el calendario», «Reunión anterior»), the Calendario (Lista / Mes, the filters, coloured dots per group), a meeting's page («Tu parte», «La reunión», «Llenar por alguien más», «Editar el programa», native since J2a where `programEditable`) and «Mi parte» as a sheet (music, note with N/300, helpers, «Guardar mi parte»). A 409 keeps the text and asks to look and save again; a lost answer reloads and compares before saying «Guardado». The answer stays in memory only. Group colours are identity only. Spec `docs/superpowers/specs/2026-12-10-native-jovenes-design.md`. |
| Planear Jóvenes (J2a) | `GET /api/app/v1/jovenes/planner?month=`, `GET …/jovenes/meetings/{token}?date=`, `GET|PATCH …/jovenes/meetings/{token}/program`, `POST …/jovenes/meetings`, `PATCH|DELETE …/jovenes/meetings/{token}` | Bearer; the planner and the meeting writes need `{ministry: "jovenes", as: "planner"}` (an admin, or a leader of at least one group), the two by-token reads and the program save `as: "member"` (the writer decides); then the `jovenesEvents` rollout. The web's `/jovenes/admin` from «Planear»: the month as the title with ‹ › arrows and the lede, «Sábados · Clases · Grupos» (admins open on Sábados, leaders on Clases since J2b), the month map (a dot per meeting in its audience's colour, a ring for a draft), Saturday cards (leaf, Encargado/Apoyo/Comparte with faces, «Borrador», the admin-only «no disponible» line, notes, «Editar» and «Programa» for admins), «Sin reunión» outlines with «Crear», «Nueva reunión» and «Copiar para WhatsApp»; group cards (chips with monograms, «Creada por …» on a shared one, «Editar» where the web allows it); «Clases» native since J2b (row below). Sheets: the Saturday meeting (date, optional Hora/Llegada, Qué, Lugar, four people pickers with «Escribir un nombre…», Notas, Publicada, two-step «Borrar reunión»), the group meeting (five group toggles, the shared-meeting note, the «ya no podrás editarla» warning), and the program editor (the parts' people, «Ya llenó», free lines with ↑ ↓ ✕, «Agregar línea» to 20, «Llenar una parte por alguien más» opening the meeting natively, drafts too). The person picker searches, says «· no disponible» on the meeting's day (admins only) and keeps a person who left as «(ya no está en Jóvenes)». An unknown create repeats with the same token; an unknown edit reloads and never repeats. Spec `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md`. |
| Clases del grupo (J2b) | `GET|POST /api/app/v1/jovenes/classes`, `PATCH …/classes/{token}`, `POST …/classes/{token}/done`, `POST …/classes/book`, `GET|POST …/classes/{token}/shift`, `POST …/classes/{token}/swap`; delete through J2a's `DELETE …/meetings/{token}` | Bearer; `{ministry: "jovenes", as: "planner"}`, then the `jovenesEvents` rollout, then the group must be one the reader plans. The «Clases» segment of «Planear»: group chips (an admin's five, a leader's led groups), the roster («Rol» menu when there is more than one) with «N de M clases hechas», «Anteriores (N)» folded, the months, and class cards (leaf and rail in the group's colour, Libro/Corazón chip, «Borrador», the responsable's face, the «no disponible» line for whoever may see it, clock, place, notes) with «Hecho» (a round check; the card greys while it saves, no optimistic flip) and «Opciones» (Editar · No hubo clase: recorrer · Cambiar con…). Sheets: the class (Rol with the group's rosters as suggestions, Fecha, Hora, Título, Tipo with the Corazón help, Responsable with «Escribir un nombre…», Lugar, Notas, Publicada, two-step «Borrar clase»), «Nuevo libro» (Libro, capítulo, cuántas, primera clase, cada cuántos días, Hora, Lugar, the rotation with ↑ and quitar, Publicadas, and the list of rows to create, each ticked as its chunk lands; tokens minted once, ten rows a request, «Intentar de nuevo» resumes with the same tokens; the form opens again only when nothing can have been written), «Recorrer» (the server's preview, the collisions in the warning colour, «No se puede deshacer de un toque…») and «Cambiar con…» (the roster's other open classes, pick one, «Cambiar»). A lost shift, swap or «Hecho» reloads and never repeats. Spec `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md`. |
| Service messages (admin, A-W2) | `GET /api/app/v1/admin/service-threads/[roleId]`, `POST …/messages`, `PATCH`/`DELETE …/messages/[key]`, `PUT …/pastor-message`, `PUT …/team-notes` | Bearer; an active admin or super-admin (the web's rule, no ministry check), re-read fresh on every call. The web dialog «Mensajes del servicio» on the iPhone, through the SAME writers (`serviceThreadCommit.ts`): the pastor's message (`{ body, observed }`, the stamp the read gave; the first appearance on a published service mails the leads), the live setlist's team note (`{ teamNotes, observed: { id, rev } }`, sends nothing), and the conversation (`{ body }`; mails the leads when published) where an admin edits or deletes only their own service-thread messages. The read sends the service thread and the proposal's thread APART (`serviceMessages`, `proposalMessages`, names and `mine`, `editable`); a message write answers `{ serviceMessages }` (null = keep what is shown), so the leads' rows stay on screen. A refusal is `{ error, conflict, details?: { issues } }`. Opened from a service's detail or under «Próximo servicio» on Inicio (published, today to +95 days) or, for a draft, from the Admin tab's «Servicios sin publicar» (`GET /api/app/v1/admin/draft-services`: the unpublished services today to +95 days, names only; amendment A11). A lost answer: the message waits for two reads before «Reintentar» (`MessageOutbox`); a pastor or team-note 409 is re-read and called «Guardado» when the stored text is what was sent; the sheet cannot be swiped away while a message is unsettled. Spec `docs/superpowers/specs/2026-11-28-native-service-messages-design.md`. |

**Redirects.** Production and preview: only `<origin>/app/callback/ios` and
`<origin>/app/callback/android` (verified `https`; when the app is not installed, or before the OS has the association file, they
land on an inert page «Abre la app Backstage para terminar de entrar»). Local `next dev` only:
`app.vercel.owt-backstage:/oauth/callback/{ios,android}`.

**Answers the apps must handle.** `401 invalid_token` → refresh, then sign in again;
`401 account_disabled` (or `invalid_grant` with `error_description: account_disabled` from the token
route) → sign out and show «Tu acceso está desactivado»; `403` → the person lacks the level; `503`
(`temporarily_unavailable`, with `Retry-After`) → keep the tokens and retry later, never sign out
(a refresh 503 follows the single-flight rule below).
A refresh `invalid_grant` means the grant is gone (revoked, reused, 90 days): sign in again.

**Requirements recorded for the native slices** (spec §10 A10, D3, A15):

- iOS: `ASWebAuthenticationSession` with an `https` callback (iOS/iPadOS 17.4+, macOS 14.4+),
  `prefersEphemeralWebBrowserSession`; the `apple-app-site-association` lists the app under BOTH
  `webcredentials` and `applinks`. iPhone XS/XR or newer. **Served** at
  `/.well-known/apple-app-site-association` (a `beforeFiles` rewrite to the static
  `/api/app/association/apple`, `app/appAuth/appleAssociation.ts`): app id
  `2NM4872N5S.com.owtBackstage.app` (Team ID + bundle id, both public), `applinks` limited to
  `/app/callback/ios`. Apple's CDN refreshes its copy on its own schedule (hours to a day), so a
  first TestFlight build may need a day before the https callback reaches the app. The app itself
  is `native/ios` (README there).
- Android: Auth Tab with a verified `https` redirect (Chrome 137+; launch it in the Chrome package
  explicitly), an `autoVerify` App Link for `/app/callback/android`, minSdk 31 (Android 12). The
  server refuses Android 11 and older at sign-in. No Chrome Auth Tab → «Para entrar necesitas Chrome
  actualizado». Testing on a phone can use the debug or upload key's fingerprint in `assetlinks.json`;
  a Google Play organization account may itself need the D-U-N-S number.
- Both: ignore any callback without a matching pending `state` and verifier; never retry the token
  POST automatically (OkHttp `retryOnConnectionFailure` off for that call; URLSession without
  automatic retry) — a silent retry of a refresh is a reuse, and a reuse revokes the session.
- Both: **refreshes are single-flight** across the app and everything sharing its keychain or
  storage (widgets, extensions): one refresh at a time, and every caller waits for it and reads the
  tokens it stored. After a refresh answers 503, first re-read the stored refresh token: if another
  flight already replaced it, use the new one. `503` with `error_description: refresh_in_progress`
  (no `Retry-After`) means a concurrent refresh of the SAME token won: never resend that token —
  re-read storage. Any other refresh 503 may be retried with the same token after `Retry-After`; if
  the earlier attempt had in fact committed, that retry is a reuse and the person signs in again
  (one tap), which is the worst case.

**Developing against local.** The dev deployment is behind Vercel SSO, which an app cannot pass.
Run `next dev` with `APP_AUTH_SECRET` in `.env.local`; the iOS Simulator reaches it as `localhost`,
the Android emulator after `adb reverse tcp:3000 tcp:3000` (its `10.0.2.2` host is refused by
design). Physical phones sign in only against production through the verified redirect.

**Release smoke test** (after the production release, spec §10 A11). One flow by hand: open
`/app/authorize?...` with `redirect_uri=<origin>/app/callback/ios` and a known verifier, tap
«Entrar», copy `code` from the callback page's URL, then with `curl`: exchange the code, `GET
/api/app/v1/me` with the access token, refresh once, present the FIRST refresh token again (must
answer `invalid_grant` and revoke the grant: the second refresh token must now fail too), and call
the revoke endpoint. Check «Apps conectadas» in `/me/ajustes` along the way.
First real-phone run: 2026-11-25, TestFlight build 0.1.0 (5.1) on Frank's iPhone, against production: sign-in
through the verified redirect, `/me`, a cold relaunch that kept the session, and sign-out all worked. The
refresh-token reuse check above has not been done by hand yet (the server's unit tests cover it).

**Closing sessions.** The person: `/me/ajustes` → «Apps conectadas» → «Cerrar sesión en ese
dispositivo». A super-admin, for a lost phone: «Personas» → ⋯ → «Cerrar sesiones de la app».
Disabling a member's access refuses their app within 30 s (the server's live-access cache); no extra step. A revocation takes effect within the same 30 s.

---

## Prerequisites (install on your Mac)

The JavaScript side (`@capacitor/*`) is already installed. To generate/build/sign the native apps
you must install these locally — they can't be set up from the repo:

| Tool | How | Needed for |
|---|---|---|
| **Node 22 LTS** | already set (`nvm use` reads `.nvmrc`) | everything (Capacitor 8 requires Node ≥22) |
| **Xcode** (full) | Mac App Store (~7 GB) | iOS build/sign/run |
| **Xcode CLT** | `xcode-select --install` | iOS tooling |
| **Android Studio** | https://developer.android.com/studio | Android SDK + build/run |
| **JDK 17** | `brew install --cask temurin@17` | Android (Gradle) |

After Android Studio: open it once, install the SDK, and ensure `ANDROID_HOME` is exported in
`~/.zshrc` (e.g. `export ANDROID_HOME="$HOME/Library/Android/sdk"`).

## Store accounts

- **Apple Developer Program** — $99/year — https://developer.apple.com/programs/
- **Google Play Console** — $25 one-time — https://play.google.com/console/

---

## Before the first build — `capacitor.config.ts` (done)

Both required values are now set:
1. **`server.url`** → `https://owt-backstage.vercel.app`.
2. **`appId`** → `com.owtBackstage.app`, **`appName`** → `Backstage` (renamed from `OWT Backstage` 2026-11-10, before any store release; ⚠️ the `appId` is what is permanent once published — the display name can change in a later release).

Still pending: set **Vercel → Settings → Node.js Version → 22** so prod matches local (`.nvmrc`).

---

## Phase 1 — generate native projects & run (online wrap)

> **Status:** `ios/` and `android/` are generated and **committed** to the repo.
> Remaining local setup: Xcode (iOS plugins resolve through Swift Package Manager — there is no Podfile) and JDK 17 + Android Studio (Android).

```bash
nvm use                  # Node 22 from .nvmrc
# npx cap add ios        # already done — ios/ is committed
# npx cap add android    # already done — android/ is committed
npx cap sync             # copies config + fallback webDir into native projects (run on each machine)

npx cap open ios         # opens Xcode → pick your Team, set signing, Run on a device/simulator
npx cap open android     # opens Android Studio → Run
```

In Xcode: select the project target → Signing & Capabilities → check "Automatically manage
signing" → select your Apple Developer team.

### Ship to testers
- **iOS:** the Capacitor wrap is NOT shipped: the native app (`native/ios`) took over its bundle id.
  TestFlight builds come from Actions → «iOS TestFlight» (`.github/workflows/ios-testflight.yml`,
  `ASC_*`, `IOS_DIST_P12*` and `IOS_APPSTORE_PROFILE` secrets in `docs/SECRETS.md`).
- **Android:** Android Studio → Build → Generate Signed Bundle (`.aab`) → upload to Play Console →
  Internal testing track.

> Phase 1 requires a network connection (it loads `server.url`). Offline comes in Phase 2.

---

## Phase 2 — offline bundle (summary)

1. Restructure into pnpm workspaces: `apps/web` (current app = website + API + Studio),
   `apps/mobile` (static export), `packages/shared` (components + medley/ICS/lyrics/search logic).
2. Convert the 8 server-fetching pages to client-side fetching via the existing `/api` routes.
3. Remove static-export blockers: swap the 7 `next/image` usages (use `@sanity/image-url`),
   set `output: 'export'` on the mobile build.
4. Add an offline cache (IndexedDB, stale-while-revalidate) in `packages/shared`.
5. **Auth migration (mandatory):** the app is gated by `proxy.ts` (next-auth `withAuth`) apart from a small public allow-list —
   auth pages, the cron routes, the A3 identity route, the theme gallery (ADR-0017), and the
   ungated MCP/OAuth routes ([MCP.md](MCP.md) lists what enforces each).
   The bundled client must authenticate with a **bearer token**, not a cross-origin cookie —
   add a token endpoint and store it via Capacitor Secure Storage.
6. In `capacitor.config.ts`: remove the `server` block, set `webDir: "out"`, `npx cap sync`.

## Phase 3 — native features

- **Push:** `@capacitor/push-notifications` + FCM/APNs; hook the existing `revalidate*()` calls in
  `app/api/admin/setlists/route.ts` and `app/api/admin/roles/*` to also notify affected members.
- **Camera:** `@capacitor/camera` → POST to the existing `app/api/me/photo/route.ts` (unchanged).
- **Calendar:** a calendar plugin fed by `app/utils/ics.ts` / `icsDownload.ts` (`DownloadCalendarRow`).

---

## Native plugins in use

| Plugin | Used by | Web behaviour |
|---|---|---|
| `@capacitor/text-zoom` | `app/utils/textZoom.ts` | **same mechanism as native.** The iOS plugin bridges only `getPreferred`; `set` falls through to the package's own JS, which assigns `document.body.style.webkitTextSizeAdjust`. So both platforms end at one CSS property — the web path writes it on `documentElement` instead of `body`, which inherits the same. Layout must therefore survive TEXT growing while px/rem boxes do not: see `app/utils/__tests__/textZoomLayout.test.ts`. |
| `@capgo/capacitor-social-login` | `app/utils/native.ts` | not loaded |
| `@capacitor/haptics` | `app/utils/haptics.ts` — `haptic("light")` on a toggle flip or a segmented thumb move, `haptic("selection")` on a tab press (spec decision D) | no-op: `isNativeApp()` is false, the module is never imported |

### Adding a plugin

1. `npm install <plugin>` — the dependency goes in `package.json` like any other.
2. `npx cap sync ios` — regenerates `ios/App/CapApp-SPM/Package.swift` (managed by the
   CLI, never hand-edited) so Xcode resolves the plugin's Swift package from
   `node_modules`. Commit the regenerated file: `ios/` is committed on purpose.
3. Import the plugin LAZILY behind `isNativeApp()` (`app/utils/native.ts` is the
   pattern) so the web bundle and SSR never see it.
4. A new native plugin means a new iOS build before the team's installed app has it;
   until then the util must degrade silently — `haptic()` swallows the failure.

## Safe area and the tab bar

`BottomNav` (phone-only, `lg:hidden`) carries the bottom safe-area inset itself
(`env(safe-area-inset-bottom)` padding inside the bar) and publishes its own
MEASURED height as `--bottom-nav-h` on `<html>`, plus a `has-bottom-nav` class,
while it is on screen. Fixed-bottom elements must clear either the inset (when
the bar is absent) or the bar's own height (which already includes the inset) when
it is present. Elements that must also clear the inset when the bar is absent use
`max(env(safe-area-inset-bottom), var(--bottom-nav-h, 0px))` (toasts); elements
that sit flush on the bar use `var(--bottom-nav-h, 0px)` alone (the audio
transport, whose own inset padding is zeroed under `html.has-bottom-nav`; the
song FAB). `bottomNavOffsetSync.test.ts` is the guard; a new fixed-bottom element
joins its list.

## Notes

- `ios/` and `android/` are generated by `cap add` and **are committed** (Capacitor's recommendation,
  for reproducible signing). Build artifacts (`Pods/`, `build/`, `.gradle/`, `DerivedData`, copied web
  assets, generated `capacitor.config.json`) are excluded by the native dirs' own `.gitignore` files
  and are regenerated by `npx cap sync` on each machine.
- Capacitor 8 needs Node ≥22 — the repo is pinned via `.nvmrc` and `engines.node`.
  The pin is an *exact* `22.x` for a separate Vercel reason: [ADR-0002](adr/0002-node-pinned-to-exact-22x.md).
- Optional later upgrade path: Node already current; staying on Capacitor 8.
