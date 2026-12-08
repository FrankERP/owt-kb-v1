# «Disponibilidad» on the iPhone — screen design

Made with Fable 5.2 on 2026-12-08. No mockup was drawn for this one; the sketches below are the frames. This file is the screen design only; the slice's spec (A-M5) owns the doors, the wire and the tests, and where the two differ the spec wins. Copy is Spanish and final unless marked. Fonts and the uppercase section titles are the house's and unchanged; every colour is a `BS` role from `Theme.swift`.

The web screen this replaces on the phone is `/admin` → «Disponibilidad» (`AvailabilityPanel.tsx` + `AvailabilityProposals.tsx`): the header with the conflict count, «Conflictos» (replacement proposals, «Se quedan así», «Aplicados…», «No disponible en próximas fechas») and «Matriz» (people × the next 14 services). The phone writes ONLY through the two writers the web's buttons call (`applyAvailabilityFix`, `setConflictKept` in `availabilityFixCommit.ts`, ADR-0079) and triggers the same sweep; it never edits a service itself.

## 1. The idea: one answer, three questions, the server's words

The web tab answers three questions on two screens fed by three requests (`/api/admin/members`, `/api/admin/roles`, `/api/admin/availability-conflicts`), and its own comments record how the two halves can disagree. On the phone:

1. **One read, one truth.** A single door returns the conflicts with their proposals, the kept and applied lists, and the next 14 services with who is assigned, who marked the day, and the notes. The header count, the cards and the two overview lenses are drawn from the same answer, so they cannot contradict each other, and there is exactly one failure state.
2. **Three lenses, one per question.** «Conflictos» (what needs a decision), «Fechas» (for each service: who is on it and who cannot), «Personas» (for each person: where they serve and what they marked). «Fechas» and «Personas» together are the matrix, read along each axis instead of scrolled sideways.
3. **The phone shows; the server judges.** Every option, every «rompe esta regla» line, every refusal sentence is the server's. «Aplicar» sends back the option exactly as the read gave it; the server re-derives it on a fresh read before writing. The phone composes no rule sentence and ranks nothing.
4. **A decision is one tap; a rule-breaking decision is two.** A clean proposal applies from its card. An option that breaks rules opens a confirmation that repeats what it breaks (§7).

Why this is better than the web, not just smaller:
- **Faces.** A proposal reads «Lead → Marisela» with Marisela's photo; the person who cannot serve is a photo too. On the web it is a run of text.
- **The note is on the conflict.** The web shows the reason someone gave («boda de mi hermana») only in the fallback list and in a matrix tooltip. Here it sits on the conflict card, where the decision is made.
- **The matrix answers a question.** The web's grid needs a horizontal scroll, a sticky column and a hover to read one note. «Fechas» says «2 no pueden, 1 de ellos asignado» per service; «Personas» says «sirve 3, marcó 2, 1 conflicto» per person; each opens a sheet with every state in words and every note in full.
- **A failure cannot look like good news.** With one read there is no second list drawing its own reassuring emptiness beside an error (§9).
- **«Aplicar de todos modos» is confirmed**, with the broken rules and the service's state («publicado») repeated before the write.
- **From a conflict the server cannot solve, one tap opens the service's team editor** (A-W4), instead of «Reasígnalo a mano en Servicios».
- **The count follows you.** The Admin entry says «3 conflictos por resolver» before the screen is opened (and, optionally, a badge; §11).

## 2. Screen map

```
Admin tab
 └─ entry «Disponibilidad»                              (after «Reglas del planeador»)
     └─ D  Disponibilidad  (push, full screen)
         ├─ lens «Conflictos»   D1
         │    ├─ S1 «Otras opciones»                     (sheet, medium→large)
         │    ├─ S2 «Aplicar de todos modos»             (sheet, medium; not dismissible while saving)
         │    └─ → the service's team editor (A-W4)      (push; «Abrir el servicio»)
         ├─ lens «Fechas»       D2
         │    └─ S3 Hoja de un servicio                  (sheet, large)
         ├─ lens «Personas»     D3
         │    └─ S4 Hoja de una persona                  (sheet, large)
         └─ «···» sheet: Revisar ahora · Qué significa cada marca · Volver a cargar
```

**Entry** (Admin tab, directly after `RulesEntry`, same card): glyph `calendar.badge.exclamationmark`, «Disponibilidad». Subtitle, from the entry's own count (§11):
- conflicts to resolve: «3 conflictos por resolver» in `negative`, semibold; one: «1 conflicto por resolver»;
- none: «Quién no puede y quién lo cubre» in `inkDim` (the neutral description — NOT «Sin conflictos»: the entry's count may be minutes old);
- count unknown (not loaded, or its read failed): the same neutral description. The entry never says «sin conflictos».

## 3. D — the frame every lens shares

Pinned header: back «‹», title «DISPONIBILIDAD» (`bsDisplay`), «···». Under it the status line (`bsBody(15)`), then `BrandSegments` with counts: «Conflictos 3 · Fechas 14 · Personas 18». The lens is remembered for the visit; a new visit opens «Conflictos».

Status line, always from the read:
- «**3 por resolver** en los próximos servicios» — the number and «por resolver» in `negative`;
- with kept ones: «**3 por resolver** · 1 se queda así»;
- only kept ones: «**Nada por resolver** · 1 se queda así» («Nada por resolver» in `positive`);
- none at all: «**Sin conflictos** en los próximos servicios» («Sin conflictos» in `positive`), the web's sentence;
- the read could not judge (§9, blocked): «**2 conflictos** · sin propuestas» in `negative`;
- while a refresh is in flight the line keeps its last value and gains a small spinner; it is never blanked to a reassuring default.

The web's count is every assigned-and-unavailable pair in the next 14 services, kept ones included, so a deliberate «Mantener así» keeps the header red forever. The phone splits them: red is only what still needs a decision.

**Pull to refresh** on every lens re-reads the one door. **Stale answer:** the screen re-reads when it appears, when the app returns to the foreground, and before any write if the answer is older than 5 minutes (the write waits for the fresh read; if the option it was for is no longer there, see «the answer moved» in §8). After every write the screen re-reads quietly (no skeleton), as the web's `refreshQuietly`.

**Loading** (first read): `SkeletonGroup` — the status line and three card blocks; label «Cargando disponibilidad». The segments are visible but disabled, with no counts.

## 4. D1 — «Conflictos»

Top to bottom:

### 4.1 «PROPUESTAS DE REEMPLAZO · 3»

Lede (only when there is at least one): «No cambio ningún servicio por mi cuenta: tú decides. «Aplicar» guarda el cambio como si lo hicieras en Servicios.» (the web's sentence).

One card per open conflict (`CardSurface`, radius 16), in the read's order:

```
┌──────────────────────────────────────────────┐
│ (face 40) Hans                    [publicado]│
│           no puede el domingo 14 de diciembre│
│ ✎ «Boda de mi hermana»                       │
│ ─────────────────────────────────────────────│
│ PROPUESTA                                    │
│ Lead   →  (face 28) Marisela   pasa de BGV   │
│ BGV    →  (face 28) Lia                      │
│ Bass   →  ( ╌ )     queda vacío              │
│                                              │
│ [        Aplicar        ]   [ Otras opciones ]│
└──────────────────────────────────────────────┘
```

- **Head:** the person's face (40 pt) and name (`bsBody(17, .semibold)`), then «no puede el » + the service label exactly as the read gives it (`service`, the server's `serviceLabel`) in `inkMuted`. Pill at the right: «publicado» (`accent` hairline) or «borrador» (`inkDim` hairline) — the web's two words.
- **Note:** when the person left a note for that day: note glyph + the note in `inkDim`, up to three lines, the rest in S3/S4. No note, no line.
- **«PROPUESTA»** (`bsLabel`, uppercase): one row per seat of the first option — seat name (fixed 64 pt column, `inkMuted`), «→», the face (28 pt, `TeamFace.entering`'s green ring) and name of who takes it; «pasa de BGV» after the name in `inkDim` when the option says so (`movedFrom`); an empty seat is a dashed circle and «queda vacío» in `warning`. These rows are the web's `seatRun` laid out as a table; the words («pasa de», «queda vacío») are the web's.
- **Buttons:** «Aplicar» (`BrandButtonStyle`, takes the remaining width) and «Otras opciones» (quiet, 44 pt) → S1. When the read gave only one option the second button reads «Más» and S1 holds only «Mantener así».

**A conflict with no proposal** (`none`), same card, no «PROPUESTA» block:
- the seats the person holds as a line: «Tiene: Lead, Bass» (`inkMuted`);
- the reason in `negative`, the web's three sentences, with «Servicios» turned into the phone's action:
  - `no_candidate` (and no fallbacks): «Nadie disponible pasa las reglas. Reasígnalo a mano.»
  - `song_lead`: «Dirige canciones en la noche de alabanza: cámbialo a mano.»
  - `unchecked`: «No se pudo revisar este servicio (falta el registro de equidad del mes, o el servicio no se puede editar).»
- buttons: «Abrir el servicio» (quiet outline → the team editor for that service; hidden when the read says the service cannot be opened) and «Mantener así».

**A conflict where nobody passes every rule** (`fallbacks`): instead of «PROPUESTA»:
- intro in `warning`: «Nadie pasa todas las reglas. Estas opciones rompen alguna; aplícala solo si estás de acuerdo:» (the web's sentence);
- each fallback is an inset block with a 2 pt `warning` rail: its seat rows as above; under them «ROMPE · 2» and one line per broken rule, verbatim from the read (`breaks[].line`), each starting with a `warning` dot; then «Aplicar de todos modos» (outline, `warning` text, 44 pt) → S2. Up to four blocks (the server's cap); from the third on they sit behind «Ver 2 opciones más».
- last row of the card: «Abrir el servicio» · «Mantener así».

**Empty** (no open conflicts, read judged): a quiet panel, check glyph in `positive`: «Nadie asignado tiene marcada una fecha en la que le toca servir.» (the web's sentence). The sections below still show.

### 4.2 «SE QUEDAN ASÍ · 1»
Only when there are kept conflicts. Rows (56 pt): face 32, «**Gali** sirve el sábado 20 de diciembre aunque lo marcó como no disponible.» (the web's sentence, name semibold), the note under it when there is one, trailing «Deshacer» (quiet, 44 pt).

### 4.3 «APLICADOS · ÚLTIMOS 30 DÍAS · 2»
Lede «Solo servicios por venir.» Rows: the service label semibold; under it one line per seat: «Lead: Hans → Marisela», «Bass: Hans → queda vacío» with two 22 pt faces. Read-only. More than three: the rest behind «Ver los 4».

### 4.4 Foot
«Revisar ahora» as a quiet full-width row with `arrow.clockwise` and, under it in `inkDim`: «Vuelve a juzgar todos los conflictos y avisa de los nuevos.» (also in «···»). §8 has its states.

## 5. S1 — «Otras opciones»

Sheet for one conflict. `SheetTitle` eyebrow: the person's name; title «OTRAS OPCIONES»; under it the service label and the pill.

- **«ELEGIR OTRO · 3»**: the alternatives (the read's options after the first, at most three), each a block with its seat rows and its own «Aplicar esta» (outline, 44 pt). What differs from the proposal is marked: the seat rows whose person is not the proposal's carry the name in `ink` semibold, the rest in `inkMuted` — decoration over the server's data, not a judgement.
- With no alternatives: «No hay otra opción que pase las reglas.»
- **«O DÉJALO COMO ESTÁ»**: row «Mantener así» · «Hans sirve ese día aunque lo marcó. No te lo vuelvo a proponer mientras ese conflicto siga.» → writes at once (it is reversible with «Deshacer»), closes the sheet.
- «Abrir el servicio» (quiet) · «Cancelar».

«Aplicar esta» behaves exactly as the card's «Aplicar» (§8); the sheet closes when the write starts and the card shows the busy state.

## 6. D2 «Fechas» and D3 «Personas» — the matrix, twice

Both lenses cover the same window as the web's matrix: the next 14 services from today (CDMX), in date order, and the same people: anyone assigned to one of them or with any upcoming marked day. The four states keep the web's glyphs and tones, and each has a shape of its own so colour is never the only signal:

| State | Web legend | Mark (22 pt) | Phone words |
|---|---|---|---|
| assigned and unavailable | «Asignado + No disponible» | filled `negative` wash, «!» | «Asignado y no disponible» |
| assigned | «Asignado» | `accent` hairline, «✓» | «Asignado» |
| unavailable, not assigned | «No disponible (no asignado)» | `warning` hairline, «×» | «No disponible» |
| neither | «Sin datos» | small `inkDim` dot | «Sin asignar y sin marcar» |

The legend is one tap away («···» → «Qué significa cada marca», the four rows above) and is also the footer of D3.

### 6.1 D2 — «Fechas»

One card per service, grouped under month titles («DICIEMBRE», «ENERO 2027»):

```
┌──────────────────────────────────────────────┐
│ [14 ] Domingo 14 de diciembre     [publicado]│
│ [DIC] 11 asignados · 3 no pueden             │
│ ! (face) Hans — Lead, Bass   ✎ Boda de mi…   │
│ × (faces ×2) Anel y Lia no pueden             │
└──────────────────────────────────────────────┘
```

- Date leaf (`MiniLeaf`, tinted by `ServiceTone` for the service's day) and the service label; pill «publicado»/«borrador».
- Count line: «11 asignados · 3 no pueden» (`inkMuted`); when nobody marked the day: «11 asignados · nadie marcó este día».
- **Conflict rows** (one per assigned-and-unavailable person): «!» mark, face with a `negative` ring, name, the seats they hold, the note. A kept one adds the pill «se queda así» and uses `inkDim` instead of `negative` for the ring.
- **Unavailable-not-assigned line:** «×» mark, a `FaceStack` of up to four, «Anel y Lia no pueden» / «Anel, Lia y 2 más no pueden».
- Tap anywhere → S3. A card with a conflict has a 3 pt `negative` rail; a card where nobody marked anything is one line shorter and has no rail.
- Filter chip row above the list: «Todos · Con conflicto 2 · Alguien no puede 6».

**S3 — Hoja de un servicio.** Header: leaf, service label, pill. Sections, each with its count, in this order:
1. «ASIGNADO Y NO DISPONIBLE · 1» — rows: face, name, seats, the note in full; trailing «Ver propuesta» → closes the sheet, switches to «Conflictos» and scrolls to that card (or, for a kept one, the text «Se queda así»).
2. «NO DISPONIBLES · 2» (not assigned) — face, name, note in full.
3. «ASIGNADOS · 10» — grouped by seat category as the service cards do (Lead · BGV · Coro · Instrumentos · FOH): face, name, seat.
4. Footnote: «Los otros 9 no están asignados ni marcaron este día.»
Foot: «Abrir el servicio» (→ team editor) · «Cerrar».

### 6.2 D3 — «Personas»

Search «Buscar persona» (16 pt field) and the chip row «Todos · Con conflicto 2 · Marcaron fechas 6». Rows alphabetical (`es`), as the web's matrix:

```
(face 36) Hans                          1 conflicto
          No puede: 14, 20 y 21 de diciembre
          ✓ ! · · ✓ × × · ✓ · · ✓ · ·
          D   E         |  ENE
```

- Line 1: face, name; trailing summary in the state's tone: «1 conflicto» (`negative`), else «Sirve 4» (`inkDim`).
- Line 2, only for someone with upcoming marked days — the web's «No disponible en próximas fechas» row: «No puede: » + the date run as the server words it («20, 21 y 22 de diciembre; 3 de enero»), a conflicting day in `negative` semibold. The web cuts the run at six dates; the phone shows what fits in two lines and «+3» — the sheet has all of them.
- Line 3: **the strip** — the 14 services as 14 marks in date order (22 pt each, 2 pt gaps: 334 pt, inside the 358 pt row). Under it a hairline ruler with the month initials where a month starts. The strip is the matrix row; it is not a target — the row is.
- Tap → S4.
- Section foot: the legend (four marks with their words).

**S4 — Hoja de una persona.** Header: 56 pt face, eyebrow «DISPONIBILIDAD DE», the name in display caps.
1. «PRÓXIMOS SERVICIOS · 14» — one row per service of the window: mark, leaf, service label, and the state in words: «Asignado · Lead, Bass» / «Asignado y no disponible · Lead» (`negative`, with «Ver propuesta») / «No disponible» / «Sin asignar y sin marcar» (dim). The note under any row whose day has one.
2. «OTROS DÍAS QUE MARCÓ · 3» — upcoming marked days on which no service of the window falls: date and note. (On the web these appear only in the date run.)
Foot: «Cerrar». Read-only: an admin does not mark days for someone else, on the web either.

**Empty** (both lenses): no upcoming services → «No hay servicios próximos.»; services but nobody involved → «Sin datos para mostrar.» (the web's). No search match: «Nadie se llama así.»

## 7. S2 — «Aplicar de todos modos»: yes, it is confirmed

The web writes on the first click and its plan left a confirmation as a follow-up. On the phone it is warranted and included:
- the button sits in a scrolling list, a thumb away from «Ver 2 opciones más»;
- the write may land on a published service and cannot be undone from this screen;
- the waiver is recorded with the admin's name (`appliedBy`, `waived`).
A clean «Aplicar» stays one tap: the card shows exactly what will be written and the server re-judges it (open question 1 asks whether a published service should confirm too).

Sheet (medium; large when the lines need it):
- Eyebrow: the person's name · the service label. Title «APLICAR DE TODOS MODOS».
- «ASÍ QUEDA»: the option's seat rows.
- «ROMPE · 2» (`warning` panel): the server's lines, verbatim, in full.
- One line of state: «El servicio está publicado: el equipo ve el cambio en cuanto se guarda.» or «El servicio es un borrador.» (and, if the read says who is told, the server's sentence; §12).
- «Aplicar de todos modos» (`BrandButtonStyle`) · «Cancelar». No hold-to-confirm: the sheet is the second step.
- Footnote: «Se vuelve a revisar al guardar; si algo cambió, no se aplica.»
- Saving: the button shows a spinner and «Guardando…»; the sheet cannot be dismissed. A refusal is shown inside the sheet (§8), with «Cerrar».

## 8. Writes: busy, results, refusals

**One request at a time** (the web's `busy`). The tapped button shows a spinner and «Guardando…»; every other «Aplicar», «Aplicar esta», «Aplicar de todos modos», «Mantener así», «Deshacer» and «Revisar ahora» dims to 40 % and does not respond. Lenses, sheets that only read, and scrolling stay live. Leaving the screen while a write is in flight is allowed; the result arrives as a toast on the Admin tab.

| Action | On success | Toast (`PublicationToast` style) |
|---|---|---|
| «Aplicar» / «Aplicar esta» / «Aplicar de todos modos» | the card leaves «Propuestas» and the service appears under «Aplicados»; quiet re-read | «Aplicado en el domingo 14 de diciembre.» (the read's `service`) |
| «Mantener así» | the card moves to «Se quedan así» | «Se queda así; no te lo vuelvo a proponer.» |
| «Deshacer» | the row returns to «Propuestas» on the re-read | «Listo: la próxima revisión lo vuelve a juzgar.» |
| «Revisar ahora» | re-read | «Revisado.» — outside production: «Revisado. Fuera de producción no se guarda ni se envía correo.» |

**Refusals and failures** — a `negative` strip on the card the action belonged to (or inside S2), announced once, cleared by the next action:
- **The service or the answer moved** (409 of any kind: `stale_revision`, `no_conflict`, `not_editable`, `refused`, `not_kept`, `no_record`): «El servicio cambió; vuelve a revisar.» The phone re-reads at once; the strip stays on the card if the conflict is still there, otherwise at the top of the lens (the card it named is gone). The stale option is never retried.
- **A seat clash the save would add** (400 with `details.seatClashes`): the server's sentences, verbatim, joined — who and which seats. Under them «Abrir el servicio».
- **The server cannot judge right now** (409 `unjudgeable`): «No se pudo revisar: » + the reason's sentence (below).
- Any other refusal: «No se pudo guardar. Intenta de nuevo.»
- No connection before the request left: «No se pudo guardar. Revisa tu conexión.»
- **Unknown outcome** (connection lost after the request left): «No sabemos si se guardó.» · «Comprobar» re-reads: the conflict gone from «Propuestas» → «Sí se guardó.»; still there → the card as it was, ready to try again. The web says «Revisa tu conexión» and reloads; it never says which happened.
- `recorded: false` on a successful apply (the service was written, the bookkeeping was not): treated as success, as on the web; the next sweep closes the record.

**«Revisar ahora»** while running: the row reads «Revisando…» with a spinner (it can take several seconds); refused: «No se pudo revisar: » + reason, or «No se pudo revisar. Intenta de nuevo.» / «No se pudo revisar. Revisa tu conexión.»

Reason sentences (the web's `BLOCKED_COPY`, unchanged): «El servidor no puede leer los registros privados.» · «No se pudieron leer los servicios o las reglas.» · «Algún mes tiene servicios duplicados o incompletos; revísalo en Servicios.» · «El planificador no está en solver v3.»

## 9. Failure: never «sin conflictos»

Three levels, all from the one read:

1. **The read failed** (no answer, a bad shape, or the server could not read its sources). The whole screen below the header is replaced — no lenses, no counts, no sections:
   - panel with a `negative` hairline: «SIN DATOS» (display caps, `negative`) · «No se pudo cargar la disponibilidad. No podemos confirmar si hay conflictos.» (the web's sentence) · «Reintentar» (`BrandButtonStyle`).
   - The status line is hidden, not «Sin conflictos». The Admin entry falls back to its neutral subtitle.
2. **The server read everything but cannot judge proposals** (`blocked`: «incoherent», «engine»): the status line reads «**2 conflictos** · sin propuestas»; «Conflictos» shows a `negative` strip «No se pudo revisar: <reason>. Estos son los conflictos sin propuesta:» and then plain rows from the read's bare conflict list: face, «**Hans** marcó **14 dic** como no disponible», the note, the service, and «Abrir el servicio». No «Aplicar», no «Mantener así» (the keep writer would refuse too). With an empty bare list: the strip and «Nadie asignado tiene marcada una fecha en la que le toca servir.» «Fechas» and «Personas» work normally — they do not depend on the judge. «Revisar ahora» stays available.
3. **A refresh failed after a good read** (pull to refresh, foreground, post-write): the content stays; an amber strip pinned under the segments: «No se pudo actualizar. Lo que ves es de las 10:42.» · «Reintentar». Writes are disabled while it shows («Actualiza antes de aplicar.»), because every option on screen is tied to a revision that may be gone.

A read that ran out of its time budget returns later conflicts as `unchecked`; those cards say so (§4.1) and the lens foot adds «Algunos servicios quedaron sin revisar. «Revisar ahora» o volver a cargar los retoma.»

## 10. «···», haptics, motion

**«···» sheet:** «Revisar ahora» · «Qué significa cada marca» (the legend of §6) · «Volver a cargar».

- Segment change, chip filter: `selection`.
- «Aplicar», «Mantener así», «Deshacer» accepted: `success`. Refused: `warning`, once, when the strip appears. Request failed: `error`.
- A card that was applied or kept collapses out (0.25 s snappy) and its row fades into the section it moves to; with Reduce Motion, opacity only. Scroll position is kept across the quiet re-read (cards are keyed by the read's record id).

## 11. Where conflicts surface

- **Admin entry subtitle** (§2) — proposed as part of this slice. It needs a count the Admin tab can get cheaply (§12); it is refreshed when the tab appears and after any write on D.
- **Optional, not in this slice unless Frank wants it:**
  - a numeric badge on the Admin tab item for «por resolver» (same count; only for worship admins; cleared when zero, never shown on a failed count);
  - the pill «1 no puede» on a service's card in «Editar mes» and on the draft-services list, linking to that conflict;
  - a push notification when the sweep opens a new conflict (today that is an email).

## 12. Accessibility

- **Dynamic Type:** all text uses the `relativeTo:` fonts. Seat rows wrap the name under the seat from `xxLarge`. At accessibility sizes the D3 strip is replaced by its sentence («Sirve 4 · no puede 2 · 1 conflicto») and D2's face stacks by the count; the two card buttons stack, «Aplicar» first, never under 50 pt.
- **VoiceOver:**
  - A conflict card is one element with actions: «Hans no puede el domingo 14 de diciembre, publicado. Nota: boda de mi hermana. Propuesta: Lead, Marisela, pasa de BGV; BGV, Lia; Bass, queda vacío.» Custom actions «Aplicar», «Otras opciones», «Mantener así», «Abrir el servicio».
  - A fallback block reads its seats, then «Rompe 2 reglas:» and each line; its action is «Aplicar de todos modos, pide confirmación».
  - A strip is read as its sentence, never mark by mark. A mark in S3/S4 is hidden; the row's words carry the state.
  - Section titles are headers with their counts. The status line is announced after each re-read only when it changed. Strips and toasts post an announcement.
- **Targets:** rows ≥ 56 pt, every button ≥ 44 pt; marks are never targets.
- **Colour:** `negative` = needs a decision, `warning` = someone cannot / a rule is broken, `accent` = assigned, `positive` = clear and «quien entra», `inkDim` = nothing. Rose (`key`) and `info` are not used. Each state also has its glyph and its words.
- The search field is 16 pt.

## 13. Diferencias con la web

What the phone does differently, on purpose:
1. One read instead of three; one failure state instead of a fallback list beside an error.
2. The header counts what needs a decision and names the kept ones separately; the web counts both as «conflictos».
3. «Matriz» becomes «Fechas» + «Personas» with a sheet each; the legend's «Sin datos» is worded «Sin asignar y sin marcar».
4. «No disponible en próximas fechas» is line 2 of a person's row in «Personas» (filter «Marcaron fechas»), not a section under the conflicts; the six-date cut is gone (S4 lists every upcoming day).
5. The «⋯» menu is the sheet «Otras opciones», because an alternative is several seat rows, not a menu line.
6. The day's note is on the conflict card, the kept row and both sheets.
7. «Aplicar de todos modos» asks once more (§7).
8. «Reasígnalo a mano en Servicios» is the button «Abrir el servicio».
9. The success line is «Aplicado en <servicio>.»; the web repeats the whole seat run in its message. The run is on the «Aplicados» row instead.
10. An unknown outcome is checked and answered («Sí se guardó.»).
11. «Revisar ahora» is at the foot and in «···», not in the section header: it is not the main action on a phone, and a header button beside a count invites a slip.

What the phone cannot do: nothing the web tab does is missing. (Neither marks days for another person; that is each member's own «Mi disponibilidad».)

## 14. What the design needs from the doors (for the spec)

Beyond today's `PanelRead`:

- **One read door** that carries `PanelRead` plus the overview below — or, if the spec prefers two doors, a rule that the screen treats either one failing as level 1 of §9.
- **People as faces.** For `open[]`, `kept[]`: the person's photo. For every option and fallback seat: the taker's photo (`toName` today is a name only). For `applied[].seats`: `from` and `to` photos. Names stay display names (alias first), as today.
- **The day's note** on each open and kept conflict (the person's note for that date), which `PanelRead` does not carry.
- **Nothing for the phone to assemble on a write.** Each option and fallback should carry the exact body its button sends (today the web builds `{ roleId, rev, memberId, replacements[{ rowId, to }], waive }` itself, with member ids in it): either an opaque per-option token the apply door resolves, or the ready-made payload the phone echoes verbatim. The same for keep/undo (`roleId`, `memberId`, `date`, `serviceKind`, `published`, `rev`). The phone shows no id and needs none of them as fields; if ids stay on the wire they are echo-only.
- **A stable key per conflict** (today's `recordId`) for list identity, scroll position and «Ver propuesta».
- **The bare conflict list when `blocked`** (§9 level 2): person, photo, service label, short date, note, role reference — today `open` is empty then and the web rebuilds the list from two other requests.
- **The overview** (replaces the web's members + roles requests):
  - the next 14 services from today (CDMX): key, date, `serviceLabel`, kind (for `ServiceTone`), `published`;
  - per service: the assigned people with their seat labels across all five seats; the people who marked that date (assigned or not) with their notes; which of those conflicts are kept;
  - the involved roster: display name, photo, a stable per-person key (not shown), each person's upcoming marked days with notes, and the date run already worded as parts (`text`, optional `iso`) as `dateRunParts` does, so the phone words no Spanish date list;
  - the count of worship members who are neither assigned nor marked on a service (S3's footnote), or the roster size to derive it.
- **Counts as the server sees them:** `toResolve`, `kept` — used by the status line and by the Admin entry. For the entry (and the optional badge) a cheap way to get `toResolve` without the proposal judge (a count field on a read the Admin tab already makes, or a small door); it must be able to answer «unknown».
- **Whether a service can be opened** in the team editor from here (the reference A-W4 needs, and a flag for «not editable / past»), per conflict and per overview service.
- **Budget and freshness:** a flag when the read stopped early (`unchecked` because of the time budget, as opposed to a service that cannot be judged), and the read's time, for «Lo que ves es de las 10:42».
- **Refusals in words.** The seat-clash sentences as today (`details.seatClashes[].sentence`); the `unjudgeable` reason; ideally one `sentence` on every refusal so the phone maps no error code to copy beyond «El servicio cambió; vuelve a revisar.»
- **Sweep answer:** `mode` (`act` / `dry`) and the blocked reason, as today.
- **Optional, for S2:** one server sentence saying who is told when an applied change lands on a published service. The phone will not guess it; without it S2 shows only the published/draft line.

## 15. Open questions for Frank

1. Should a clean «Aplicar» on a **published** service also ask once (proposed: no — one tap, as the web; only rule-breaking options confirm)?
2. Lens names «Conflictos · Fechas · Personas» (proposed), or keep the word «Matriz» for the overview?
3. The Admin tab badge (§11): in this slice, later, or never?
4. «Abrir el servicio» from a conflict (proposed) pushes the team editor inside the Admin tab. Fine, or should conflicts stay a closed screen as on the web?
5. Header wording: «3 por resolver · 1 se queda así» (proposed) or the web's single count «4 conflictos»?
