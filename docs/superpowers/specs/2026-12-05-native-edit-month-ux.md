# «Editar mes» on the iPhone — screen design (A-M3)

Made with Fable 5.2 on 2026-12-05; mockup published to Frank (https://claude.ai/artifact/PSags361qh5sF8sBpKyP1f, 11 frames, dark theme). Where this file and the spec differ, the spec wins; the spec’s D9 lists the known differences (an immediate «Intercambiar», «Registrar elegibilidad» with the saved rules per D11, a partial save dropping the draft, and others). Copy is Spanish and final unless marked.

## 1. The idea: three lenses, one draft, one «Guardar»

The web grid is read in three directions: down a **column** (one service's team), along a **row** (who plays Batería all month), and by **person** (the sidebar). A 6–9 column grid cannot be read at 390 pt, so the phone gives each direction its own full-width lens over the SAME month and the SAME draft:

| Lens | Replaces | Answers |
|---|---|---|
| **Servicios** (default) | the columns | «¿Cómo va cada servicio?» |
| **Lugares** | the rows | «¿Quién toca Batería este mes?» |
| **Personas** | the participation sidebar + fairness | «¿Quién lleva de más o de menos?» |

Every seat edit, from any lens, opens the same two sheets the admin already knows from «Editar equipo» (candidate picker, person sheet), is judged by the server («Revisando…»), and lands in one month draft. One bottom bar, one confirmation in words, one «Guardar».

Why this is better than the web, not just smaller:
- Every target is a full-width row with a 48 pt hit area and a sentence, instead of a 90 px cell with a truncated name. One thumb, no horizontal scroll, no pinch.
- Moves and swaps are **chosen from a judged list**, never dragged (§5). The web's drag makes you aim first and learn the rule conflict after.
- Gaps and rule breaks are **queues you can work through** («Sin cubrir · 4»), not things to hunt for in a grid.
- Nothing is saved without a confirmation that says every change in words and who gets notified. The web has none.

## 2. Entry, month navigation, frame

**Entry:** Admin tab, an entry card in the style of `TeamEditEntry`/`GenerateMonthEntry`: «Editar mes» · «Cambia los equipos de un mes ya guardado». Pushed full screen (it hosts sheets, so it is not one).

**Header (pinned):** back «‹ Admin», title «EDITAR MES» (`bsDisplay`), a «···» circle (month actions, §8). Below it, `BrandSegments` with four months: this month to +3 («Diciembre · Enero · Febrero · Marzo»). Past months are not offered: nothing in them is editable, and reading them is the Servicios tab's job. Below that the lens control: «Servicios · Lugares · Personas» (a three-way segmented surface; the cyan capsule stays reserved for the month).

**Switching month with pending changes** asks: «¿Descartar los 5 cambios de diciembre?» · «Descartar» (negative) / «Seguir en diciembre». A draft never spans two months and is never silently dropped. Same question on back.

**States of the whole screen**
- Loading: skeleton cards (`SkeletonGroup` look of `TeamEditSkeleton`), label «Cargando diciembre».
- Load failed: «No se pudo cargar el mes.» · «Intentar de nuevo».
- Empty month: «Enero no tiene servicios guardados.» with two buttons: «Generar mes» (primary, opens the existing flow) and «Nuevo servicio» (quiet).
- Month with only past services: cards shown, strip «Todos los servicios de este mes ya pasaron. Solo lectura.»

## 3. Lens «Servicios» — the month at a glance (frame 1)

**Summary chips** (scroll with the list; each is a filter toggle, and they are the web's month-level warnings, item 13):
«8 servicios» · «Sin cubrir · 4» (amber) · «Reglas · 1» (amber) · «Con cambios · 3» (cyan, only with a draft).
- «Sin cubrir» switches the list to a flat **queue of empty seats** («Sáb 12 · Batería · Añadir»), each opening the candidate picker; filling one removes its row. Header: «Lugares sin cubrir: 4».
- «Reglas» opens a sheet «REGLAS QUE EL MES ROMPE»: each rule sentence with the services involved as tappable rows.

**Compact service card** (new `MonthServiceCard`, built from `cardSurface(tone:)`, a 46 pt `DateLeaf`, `FaceView`): about 84 pt tall so six to seven services fit on screen.
- Line 1: name in display caps («DOMINGO», «NOCHE DE ALABANZA»), time, then pills: «Publicado» (green) / «Borrador» (dim), and «2 cambios» (cyan) when the draft touches it.
- Line 2: three face stacks, Voces · Banda · Cabina. A face the draft brings in has the green ring (`entering`), a «No disponible» one an amber ring, an empty seat is the dashed amber circle from `PlannedCard`.
- Line 3, only when something is wrong: «1 lugar sin cubrir · Batería», «⚠ Hans Marín: {regla}», «Regla anulada — X: {regla}», «No cuenta para equidad».
- Past services collapse into one line at the top: «Ya pasaron · 2 · solo lectura ›». Opened, they render dimmed with a lock.

Tap a card to open the service. Long-press offers `QuickActions`: «Editar fecha y datos», «Intercambiar con otro servicio», «Publicar/Quitar publicación» is NOT here (it has its own screen).

**Highlight mode** (item 12): when a person is highlighted, a chip «Resaltando a Hans ✕» pins under the lens control, their face gets a cyan ring everywhere, cards without them dim to 45 %.

## 4. One service (frame 2)

Push, not sheet. It is `TeamEditBoardView` unchanged — Voces rows, Banda and Cabina two-column cells, «Añadir», `TeamStrip` notices — because Frank already likes it and the admin should not learn a second board.

Added around it:
- **Date strip** at the top: one 40 pt mini-leaf per service of the month in its day colour, the open one filled, a green dot on those with changes. Tap or swipe the page sideways to change service. This is how you compare two Sundays without going back.
- **Header:** `DateLeaf`, name, «11:00 · 11 personas · Cuenta para equidad», status pill.
- **«···»** (service actions): «Editar fecha y datos», «Intercambiar con otro servicio…» (opens §6 with this service filled in), «Ver en Servicios».
- No own «Guardar»: the month bar (§7) sits at the bottom here too.

Per-seat display (item 13): «Sin asignar» is the dashed «Añadir» cell; under a name, in amber: «⚠ {regla}», «Regla anulada», «no declara Batería», «Tipo: no es voz» (Tipo mismatch), «No disponible»; a row over its target shows «5 de 4» beside the row label.

**Read-only service:** `TeamStrip` «Este servicio ya pasó. Solo lectura.»; cells do not open.

**«Editar fecha y datos» sheet** (item 6): «Fecha» (`DateField`, limited to this month; days taken by the same type are disabled with «Ya hay un domingo ese día»), «Nombre» and «Hora» for a special, «Cuenta para equidad» switch with «Entra al saldo de quien sirva ese día». In a past month the switch is disabled: ««Cuenta para equidad» no se puede cambiar en un mes que ya pasó.» Button «Listo» adds it to the draft («La fecha cambia del jue 24 al mié 23»). A Noche de alabanza shows its format as text, never a control.

## 5. Editing a seat: pick, remove, move (frames 3–5)

**Candidate picker** (item 1) — `TeamCandidateSheet` reused. Groups in the planner's rank order: «Disponibles», «Sin declarar», «No disponibles», «No pueden». Each line: face, name, one note, four small bars for recent months' load, and the «VECES ESTE MES» number (the web's «Carga: n»). Notes: «Sin declarar disponibilidad», «No disponible · puedes asignarlo igual» (never blocks), «Te pregunta antes de asignar» (rule), and for «No pueden» the reason («Ya asignada: Bajo en este servicio», «Su Tipo no incluye Batería»). Search: «Buscar por nombre»; no match «Nadie se llama así.»

**Rule override** — `TeamRuleSheet` reused: the rule's sentence, «Lleva 3 veces este mes.», «No asignar» / «Asignar de todos modos», footnote «Nada se guarda todavía: después aún falta «Guardar».»

**Person sheet** (items 2, 3) — `TeamPersonSheet` plus two rows:
1. «Cambiar por otra persona» (existing).
2. «Intercambiar lugar con · este servicio» face strip (existing).
3. **«Llevar a otro servicio»** · «A un lugar libre, o intercambiar con quien esté ahí».
4. **«Ver a Tomás en el mes»** · «3 veces en diciembre · Promedio del equipo 2.4» → highlight mode.
5. «Quitar de Guitarra» (existing, negative).

**Move target sheet «¿A DÓNDE VA TOMÁS?»** (frame 4). This replaces both the web's drag and «Marcar para mover». Dragging a face across a list several screens long needs auto-scroll and two hands and hides the target under the thumb; a marked-then-tap mode leaves a modal state the admin forgets. Instead:
- Seat chips: the person's current seat first, then the seats their Tipo fits, then «Todos los lugares».
- One row per editable service with that seat, each already saying what a tap does:
  - empty → «Libre» · button «Mover aquí»;
  - occupied → two buttons «Intercambiar con Bruno» / «Reemplazarlo»;
  - «Tomás marcó «No disponible» ese día» (amber, still allowed);
  - «Te pregunta antes: sería su 4.ª vez (máx. 3)» (rule known in advance);
  - disabled with the reason: «Tomás ya toca Batería ese día» (seat clash).
- A tap runs the server check («Revisando…» on the row). A rule conflict opens the rule sheet with «No mover» / «Mover de todos modos». A refusal stays on the sheet as a red strip with the server's sentence. On success the sheet closes and a toast says «Tomás pasa al sáb 12 · Guitarra» with «Deshacer».

## 6. Lens «Lugares» — one seat across the month (frame 6)

A chip strip of every seat of the month (Lead, BGV, Coro, instruments, FOH), a count badge on those with gaps, ending in «+ Lugar». Under it the seat's title («BATERÍA · Banda · 6 de 8 cubiertos») and one row per service: date leaf, who is there (or «Sin asignar» + «Añadir»), draft marks («Entra (antes Iván Soto)»), warnings («no declara Batería»). Rows open the same picker / person sheet. Voice seats list several faces per row.

- **«Copiar a todo el mes»** (item 4; instrument and FOH seats only): asks «¿De qué servicio?» (the rows, pick one), then a confirmation «COPIAR BATERÍA A TODO EL MES»: «Bruno Acosta entra a Batería en 6 servicios.» followed by the list «Reemplaza a: Iván Soto (vie 18), Tomás Ponce (dom 20)…» and «No toca: sáb 5 y dom 6 (ya pasaron)». Buttons «Copiar a 6 servicios» / «Cancelar». It enters the draft, each service judged.
- **«+ Lugar»** (item 5): sheet with a two-way choice «Instrumento / Rol FOH», a name field («Nombre», 16 px), «Añadir al mes». Appears as an empty row in every editable service.
- **Remove a row:** the seat's «···» → «Quitar Batería del mes», enabled only when empty everywhere; otherwise disabled with «Primero quita a las 6 personas que lo ocupan».


## 7. Pending changes and saving (frames 1, 11)

**Bar** (`TeamEditBar` reused, month-wide): «5 cambios en 3 servicios», the first change in words, «y 4 más»; «Deshacer» (last edit, including a copy or a swap as one step); «Guardar». States inside the bar: «Revisando…» (Guardar waits), warning strip «2 avisos · …» expandable, hidden when the draft is empty.

**Confirmation sheet «GUARDAR DICIEMBRE»:** eyebrow «5 cambios · 3 servicios»; one group per service (day-colour dot, «DOM 13 · DOMINGO», status pill) with each change as a sentence; «AVISOS · 2» in amber (overridden rules, unavailable people); a note on notifications: «El domingo 13 está publicado: Iván, Bruno y Susana reciben el aviso del cambio.»; «Guardar 3 servicios» / «Seguir editando»; footnote «Cada servicio se guarda por separado; si alguno falla te decimos cuál y por qué.»

**Saving:** the same sheet, each group gets a spinner then ✓; the button reads «Guardando…»; not dismissible.

**Results**
- All saved: sheet closes, toast «Se guardaron 3 servicios».
- Partial (item 14): title «SE GUARDARON 2 DE 3». Saved groups collapse with ✓; the failed one stays open with the server's reason («Sáb 19: alguien más cambió este servicio.») and «Volver a cargar ese servicio» / «Intentar de nuevo». Its edits stay in the draft.
- Changed underneath: «Diciembre cambió mientras editabas.» · «Descartar y volver a cargar» (existing copy).
- Unknown outcome (connection lost mid-save): «No sabemos si se guardó.» · «Comprobar». The check sorts each service into «Ya estaba guardado», «Cambió» or «Por guardar» and never resends blindly.

## 8. Month actions «···» (frame 8)

A bottom sheet «ACCIONES DEL MES», thumb-reachable rows with a one-line explanation each. The footnote states the one distinction that matters: ««Nuevo servicio» y «Limpiar mes…» escriben al momento; todo lo demás entra a tus cambios y espera a «Guardar».» Immediate actions are disabled while a draft exists («Guarda o descarta tus 5 cambios antes de…»), so a server write can never race the draft.

- **«Nuevo servicio»** (item 7, frame 9): «Tipo» chips Domingo / Sábado / Especial / Noche de alabanza; «Fecha» (this month); «Nombre» and «Hora» for the last two; «Cuenta para equidad»; strip «Se crea vacío y como borrador: nadie recibe aviso hasta que lo publiques.»; «Crear servicio». Refused: red strip with the reason («Ya hay un domingo el 20.»). On success the new service opens.
- **«Intercambiar»** (item 8, frame 10): «Equipo completo / Una sección»; for a section, chips Lead · BGV · Coro · Instrumentos · FOH; two slots filled by tapping services from a list (a Saturday is disabled against any other day in «Equipo completo»: «El sábado solo se intercambia con otro sábado»); «ASÍ QUEDARÍA» in words, including people in both («no cambia») and any rule the server will ask about; «Añadir a mis cambios».
- **«Llenar especiales…»** (item 9): checklist of the month's specials with their empty-seat counts, «Llenar 2 especiales». The result enters the draft as green «Entra» faces and the list filters to those services; a strip says «Propuesta lista: revisa y guarda.» Nothing new to learn to review it.
- **«Nuevo instrumento o rol FOH»** (same sheet as «+ Lugar»).
- **«Equidad · saldo acumulado»** (item 10): full sheet, `BrandSegments` «Dom Lead · Sáb Lead · BGV · Coro · Total», one row per person with a bar left or right of a centre line and the number (`formatFairnessTenths`). When due, a card on top: «Falta registrar la elegibilidad de diciembre» · «Registrar elegibilidad de diciembre» → confirm → «Registrada». The row in the actions sheet carries that hint so it is not missed.
- **«Limpiar mes…»** (item 11, negative, last): sheet «LIMPIAR DICIEMBRE»; «Se borran 5 borradores.»; a switch «Incluir los 3 publicados» with «Su equipo recibe el correo «ya no participas».»; the list of services to be deleted; «No se puede deshacer.»; a hold-to-confirm button «Mantén para borrar 5 servicios» (1 s, haptic) instead of a second dialog. Past services are never listed.

## 9. Lens «Personas» (frame 7)

Segments «Voces / Banda y cabina» and a sort menu («Más carga», «Menos carga», «A–Z»). «Promedio 2.4». One row per person: face, name, a stacked bar (Líder · BGV · Coro · Especial, or Instr · FOH) and the total in display digits; the bar's length is the count, so over- and under-use are visible without reading numbers. «Sin participar este mes · 3» below as faces. A card at the top links to «Equidad · saldo acumulado».

Tapping a person opens «HANS MARÍN · DICIEMBRE»: their services as rows (each opens that service), days marked unavailable, their balance, and «Resaltar en el mes». The bars use neutral blues plus the special's violet; green, amber and rose keep their meanings.

## 10. Components

Reused as they are: `TeamEditBoardView`, `TeamCandidateSheet`, `TeamPersonSheet` (+2 rows), `TeamRuleSheet`, `TeamEditBar`, `TeamStrip`, `DateLeaf`, `FaceView`, `BrandSegments`, `SheetTitle`, `cardSurface`, `BrandButtonStyle`.
New: `MonthServiceCard`, date strip, lens control, move-target sheet, seat lens rows, swap composer, save confirmation, participation rows.

## 11. Open questions for Frank
1. Past months: hidden (proposed) or readable here?
2. «Limpiar mes…»: hold-to-confirm (proposed) or a typed confirmation?
