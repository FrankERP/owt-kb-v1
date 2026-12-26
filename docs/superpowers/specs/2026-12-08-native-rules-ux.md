# «Reglas del planeador» on the iPhone — screen design

Made with Fable 5.2 on 2026-12-08. Mockup: `/tmp/rules-mockup/index.html` (7 frames, 390 pt, dark theme, production data). This file is the screen design only; the slice's spec owns the doors, the wire and the tests, and where the two differ the spec wins. Copy is Spanish and final unless marked. Fonts and the uppercase section titles are the house's and unchanged.

The web screen this replaces on the phone is `/admin` → «Generar mes» → the config step's two sections, «Grupos del solver» and «Reglas» (`MonthGenerator.tsx`: `MemberPool`, `RuleBuilder`, the three forms). The phone writes ONLY through the edit-by-parts operations of `app/utils/ruleEdits.ts` (ADR-0084); it never sends the document.

## 1. The idea: read sentences, change one thing, the server says what it means

The web shows a form per rule and one «Guardar reglas» that posts the whole document. On the phone:

1. **Everything is a sentence, and the sentence is the server's.** Cards, chips and rows show `ruleCopy.ts`'s wording as the read door returns it. The phone words nothing itself (§12 lists the two places it composes a preview and what it needs for them).
2. **One change at a time, into a draft.** A sheet edits one person, one pair, one group or one list. «Listo» puts the result in a local draft; nothing is written.
3. **The server judges every step, quietly.** After each «Listo» the phone sends the whole draft to the check («Revisando…» in the bar, as in «Editar mes»). So a refusal always belongs to the step just made, and «Revisar y guardar» opens with the answer already there.
4. **One confirmation in the server's words, one «Guardar reglas».**

Why this is better than the web, not just smaller:
- The web's form uses the solver's vocabulary («Topes», «Patrón», «Excluir de», «≥1 Presencia», «Exenta»). The phone asks questions: «Nunca le toca», «Veces al mes», «Semanas libres», «No coinciden», «Cada semana».
- The web saves with no summary. The phone shows «antes → después» for every rule, what each list change lets a person start or stop doing, and whether Auto can still run, before anything is written.
- The web discovers a bad rule set when Auto refuses to run. The phone learns it one step after the change that caused it, with «Deshacer ese cambio» beside the sentence.
- If another admin saves first, the web makes you reload and retype. The phone's draft is a list of intentions, so it is replayed on the new rules and reviewed again (§9).
- A person filter («Buscar persona») shows everything that names someone — their card, their pairs, their groups, their lists. On the web Hugo is in six places.

### The draft: a target, not a log (a change to the intended model)

The brief proposed a pending LIST of ops, appended as the admin works. Keep the list on the wire, but hold the draft as **the target state of each thing touched** (a card, a pair, a group, a list membership) and DERIVE the ops by diffing target against the rules as read, each time the check is sent. Reasons, all from `ruleEdits.ts`:

- A `pool` op that names one person under both `add` and `remove` is refused; ticking and unticking must cancel, not produce two ops.
- The 30-op cap should count net changes, not taps.
- Undoing one item («Deshacer» on a card) is deleting its target; with a log it means finding and removing a set of ops.
- After «the rules changed», the same targets diff against the new base (§9).

Derivation order: all removals first (`removeNotTogether`, `removeTogether`, `allowAgain`, `weekOn`, `removeCount`, `removePerson`), then pools (one op per list, net `add`/`remove`), then additions (`never`, `weekOff`, `count`, `cadence`, `balance`, `notTogether`, `together`). The bar's «Deshacer» pops a snapshot of the draft (one snapshot per «Listo»).

The count the admin sees («3 cambios sin guardar») is the number of LINES the last check returned, not the number of ops, so the bar and the review sheet always agree.

## 2. Screen map

```
Admin tab
 └─ entry «Reglas del planeador»                       (also a quiet link in «Generar mes»: «Ver reglas»)
     └─ R1 Inicio  (push, full screen; bottom bar when there is a draft)
         ├─ «···» sheet: Mostrar notación del solver · Volver a cargar
         ├─ R2 Listas «Quién puede»                     (push; same bar)
         ├─ S1 Hoja de una persona                      (sheet, large)
         │    ├─ S1a «¿Cuántas veces al mes?»           (sheet, medium→large)
         │    ├─ S1b «Semana libre»                     (sheet, medium)
         │    └─ P  Elegir persona                      (sheet; only when adding)
         ├─ S2 «No coinciden»                           (sheet, large)   └─ P
         ├─ S3 «Cada semana»                            (sheet, large)
         └─ S4 «Guardar reglas»                         (sheet, large; not dismissible while saving)
```

**Entry** (Admin tab, after «Editar mes», same card as `EditMonthEntry`): glyph `slider.horizontal.3`, «Reglas del planeador» · «Quién puede dirigir y qué respeta Auto». When the read reports a problem (§8) the subtitle turns amber: «Auto no puede correr: revisa las reglas».

## 3. R1 — Inicio (frame 1)

Pinned header: back «‹», title «REGLAS DEL PLANEADOR» (`bsDisplay`, two lines allowed), «···». Under it the hairline search «Buscar persona» (16 pt field). The list scrolls; order top to bottom:

1. **«ATENCIÓN · n»** — only when the read carries warnings (§8). Amber-edged panel, one row per warning, each opening the thing it names.
2. **«QUIÉN PUEDE · 3 listas»** — lede «Quién puede dirigir y quién apoya. Auto solo elige de estas listas.» Three rows in one panel: «Líder Domingo · 11 personas», «Líder Sábado · Nadie», «Soporte · 6 personas», each with a stack of four faces + «+7» and a chevron → R2 on that list. Web title «Grupos del solver» is not used: «solver» and «pool» are not words an admin says.
3. **«POR PERSONA · 11»** + «+ Añadir» — lede «Lo que Auto respeta con cada quien. Toca a alguien para cambiarlo.» One row per card: 32 pt face and name on the first line, the chips under them at the full row width (at 390 pt two chips fit per line this way; indented under the name they stack one per line). Tap → S1.
4. **«NO COINCIDEN · 7»** + «+ Añadir» — lede «Dos personas que Auto no pone juntas.» Row: the two faces overlapped, the sentence with its connective words dimmed exactly as the web (`RuleSentence.dim`). Tap → S2 for that rule.
5. **«CADA SEMANA · 1»** + «+ Añadir» — lede «Grupos de los que siempre debe haber al menos una persona.» Row: face stack, sentence. Tap → S3.
6. Footnote: «Las reglas son las mismas para todos los administradores. «Nunca…», las semanas libres y «no coinciden» también se revisan cuando editas un servicio a mano; los números al mes y «cada semana» solo los sigue Auto.» (the web's two paragraphs under the rules, in plain words).

**Chips** keep the web's tones (`RuleTone`), mapped to `BS`: `no` → `negative`, `num` → `accent`, `cad` → `inkDim` text on an accent hairline, `stale` → dashed border, struck through, `warn` → `warning`. Pairs and groups are sentences, not chips, as on the web. Colour is never the only signal: a refusal chip starts with «Nunca»/«No», a count carries its number.

**The «+ Añadir» buttons sit in each section's title row** — the web moved its three add buttons to the header after they were lost under twelve cards; here each is beside the list it adds to, 44 pt high.

**Draft marks** (anything changed on this phone and not yet saved):
- a 3 pt cyan rail on the row and the pill «Sin guardar»;
- a chip the draft adds: heavier border and a leading «+»; a chip it removes: struck through, dimmed, prefixed «Se quita:» for VoiceOver;
- a new pair or group: faces with the green ring (`TeamFace.entering`), pill «Nueva · sin guardar»;
- a removed card, pair or group stays in place, dimmed, sentence struck, pill «Se quita» (negative) and a trailing «Deshacer» — it does not vanish, so the admin can see what the save will take away;
- an edited pair or group is shown as what the ops do: the old row «Se quita» and a new row «Nueva» directly under it.

**Search / filter.** Typing a name keeps only the rows that name that person, in every section, plus a line per list they are in («En Líder Domingo»). A chip «Con cambios · 3» appears beside the search only while there is a draft and filters to changed rows. No match: «Nadie se llama así.»

**Swipe.** A pair or group row swipes left to «Quitar» (adds the removal to the draft; undo in the bar). Cards do not swipe: removing a whole card is «Quitar todas las reglas de …» inside the sheet, where its size is visible.

**Long-press** a chip or a sentence: a small popover with the solver's notation (the web's `title` on hover) and «Copiar».

**States**
- Loading: `SkeletonGroup` — three list rows, four card rows; label «Cargando las reglas».
- Read failed: «No se pudieron cargar las reglas.» · «Intentar de nuevo».
- No rules document on the server (the web's `absent`): «Todavía no hay reglas guardadas en el servidor.» · «Se crean desde la web, en Admin → Generar mes.» Nothing is editable.
- A section with nothing: «Nadie tiene reglas propias.» / «Ninguna pareja.» / «Ningún grupo.», each with its «+ Añadir».
- Pull to refresh re-reads; with a draft it asks first (§9, «Volver a cargar»).

**Leaving with a draft** (back, or the tab bar): «¿Descartar los 3 cambios?» · «Descartar» (negative) / «Seguir editando».

## 4. R2 — Listas «Quién puede» (frame 5)

Pushed screen, title «QUIÉN PUEDE», `BrandSegments` with counts: «Líder Domingo 11 · Líder Sábado 0 · Soporte 6». The bottom bar is the same one as R1.

Per list, top to bottom:
- **What the list means** (one sentence the web does not give; the facts are `ruleEdits.ts`'s `noEffectWhy`):
  - Líder Domingo: «Dirigen domingo. También pueden dirigir sábado y cantar BGV y coro.»
  - Líder Sábado: «Dirigen sábado y cantan BGV y coro. Quien está en Líder Domingo ya puede dirigir sábados: no hace falta marcarlo aquí.»
  - Soporte: «Cantan BGV y coro. Quien está en una lista de líderes ya puede hacerlo.»
- **Search** «Buscar en Líder Sábado» and **«Todos» / «Ninguno»** (the web's toggle; 44 pt).
- **Tipo warning** when the list holds someone whose Tipo no longer fits (the web's banner, here on the list it concerns): amber strip «En esta lista sin el Tipo que pide» · «No entra a Auto desde la lista. Si una regla todavía la nombra, el mes no se genera hasta que quites esa regla.» and a row per person: face, «Nombre — Líder Sábado», button «Quitar de la lista» (the web's «Quitar del pool»).
- **«PUEDEN ESTAR · 1 de 4»**: every worship member whose Tipo fits this list — 56 pt rows: face, name, a second line saying where they already are («Hoy: Soporte», «Hoy: en ninguna lista»), a 28 pt checkbox (the whole row is the target). Ticked rows sort first on load and do not jump while editing.
- **«NO APARECEN AQUÍ · 13»** (collapsed): «Su Tipo no incluye «Líder Sábado». Se cambia en Personas, en la web.» with the faces. The web simply omits them, which reads as a missing person.
- **«Mes por medio» warning** on Líder Domingo only (the web's `CADENCE_OUTSIDE_*`): amber strip «Mes por medio fuera de Líderes Domingo» and the server's sentence per person («Lia no está en Líderes Domingo: este mes no dirige domingo ni sábado de compensación.»). Unticking someone who has «Mes por medio» shows it at once, from the next check's note.
- Footnote: «Un mes que ya tiene guardado su registro de equidad conserva sus listas como estaban.»

A tick marks the row «Entra · sin guardar» (green ring); an untick «Sale · sin guardar». The effect («empieza a poder: BGV domingo») is the server's and appears in the bar's first line after the check and in S4.

Empty list: «Nadie en Líder Sábado.» No search match: «Nadie se llama así.»

## 5. S1 — Hoja de una persona (frames 2, 3)

Large sheet. Header: 56 pt face, eyebrow «REGLAS DE», the name in display caps. Edits here are local to the sheet until «Listo». Sections, in the order an admin thinks of them (the web's order is exclusions, equity, Sunday, weeks, caps):

1. **«NUNCA LE TOCA · n»** (web «Excluir de»). The eleven patterns as 46 pt toggles in a three-column grid, grouped so no label needs an abbreviation (the web's pills read «BGV dom», «Líder sáb»):
   - «Días completos»: Sábado · Domingo · Sábado y domingo
   - «En domingo»: Líder · BGV · Coro
   - «En sábado»: Líder · BGV
   - «Cualquier día»: Líder · BGV · Líder ni BGV
   On = red wash. Order inside the groups is `EXCLUSION_PATTERN_ORDER`.
2. **«VECES AL MES · n»** (web «Topes»). One row per count: «Líder en domingo» / «exactamente 2 al mes». Tap → S1a. Last row «+ Añadir un número».
3. **«SEMANAS LIBRES · n»** (web «Semanas excluidas»). Rows «Semana 3 libre» / «No le toca nada esa semana», or «Semana 2: sin BGV en domingo». Tap → S1b. Last row «+ Añadir una semana».
4. **«DOMINGOS»**: switch «Mes por medio» · «Dirige domingo un mes sí y uno no.» On, the web's explanation unfolds under it: «Solo cambia cuántas veces dirige domingo; en BGV y Coro participa igual que todos. Le toca el mes siguiente a uno en que no dirigió domingo, si puede al menos un domingo. En el mes que no le toca, de preferencia dirige un sábado. Solo aplica si está en Líder Domingo.» If the person is not in Líder Domingo the last sentence is amber.
5. **«EQUIDAD»**: switch «Fuera del balance total» · «Su carga total del mes no se compara con la del resto.» On: «Sigue contando para la equidad de cada lugar que puede cubrir (por ejemplo, Lead de domingo).» (the web's «Exenta», renamed to the chip's own words so the control and the chip match).
   - A card that still carries a «Holgura» shows, instead of nothing, a struck row «Holgura 2» · «Auto ya no la usa; solo pesa al llenar especiales» · «Quitar». That is the web's «quitar». A value cannot be set or changed here (§11).
6. **«Quitar todas las reglas de Gaby»** (negative outline, last). Confirms inline: the button becomes «Tocar otra vez para quitar» for 3 s.

Pinned foot: «ASÍ QUEDA» and the chips as they will read, changed ones marked; «Listo»; «Cancelar». «Listo» is disabled with «Sin cambios» when nothing moved. If everything was turned off, the foot says «Gaby queda sin reglas: se quita de la lista.» and «Listo» sends `removePerson` — an empty card is never left behind (the web's form refuses to save one; the ops would keep it with a note).

**Adding a person** («+ Añadir» in POR PERSONA) opens the picker P first, then this sheet empty, title the chosen name, «Listo» disabled until one rule is set («Elige al menos una regla.»).

**A card whose person the roster does not resolve, or who no longer has «Voz»**: amber strip at the top «Mau ya no canta en Alabanza (su Tipo no incluye Voz): aquí solo puedes quitar reglas.» or «Este nombre no corresponde a nadie de Alabanza: solo puedes quitar reglas.» Toggles can be turned off, rows removed, «Fuera del balance total» turned off; nothing can be added (the server refuses an add for them, §11).

**A card the server flags** shows the flag under the header in the web's words: the «exactamente» overlap message (red), «Nombre ambiguo: coincide con 2 personas» / «Nombre no reconocido en Alabanza» (amber chip).

### S1a «¿Cuántas veces al mes?» (frame 3)
- «DÓNDE»: the place, one row → a list of the eleven patterns with the web's labels (`patternLabel`: «Domingo (todo)», «Líder en domingo», «Líder o BGV (ambos)», …), grouped as in §5.1. Default «Domingo (todo)», as the web.
- «LÍMITE»: three-way control «Como máximo · Al menos · Exactamente» (default «Como máximo»).
- «CUÁNTAS»: a stepper with a 56 pt digit, 0–31. Switch «Según los domingos del mes» · «En vez de un número fijo: «los domingos del mes menos…»»; on, the stepper counts «menos 0–5» and a line translates it: «En un mes de 4 domingos: 2. En uno de 5: 3.» The web's control for this is a pill «según domingos» and a bare number.
- «SE LEE ASÍ»: the chip.
- «Listo» · «Quitar este número» (existing counts only).
- Inline, before «Listo» is enabled: «Mau ya tiene un número «exactamente» para Líder en domingo: cámbialo ahí.» when the same place + limit exists on the card (the ops key a count by place and limit, so this would silently replace it otherwise).

### S1b «Semana libre»
«SEMANA»: five 48 pt circles 1–5. «QUÉ NO LE TOCA ESA SEMANA»: default «Nada (semana libre)», or one of the other ten places. «SE LEE ASÍ». «Listo» · «Quitar esta semana».

## 6. S2 — «No coinciden» (frame 4)

- Eyebrow «REGLA NUEVA» (or «REGLA»), title «NO COINCIDEN», lede «Auto no pone a estas dos personas juntas.»
- Two slots side by side, «y» between them: face 56, name, «Cambiar»; empty: dashed circle «Elegir». Tap → P (the other person is disabled there: «Ya está en esta regla»).
- «¿DÓNDE NO COINCIDEN?»: single choice, the eleven patterns grouped «En domingo» (Líder · BGV · Coro), «En sábado» (Líder · BGV), «Cualquier día» (Líder · BGV · Líder ni BGV), «Todo el servicio» (Domingo · Sábado · Sábado o domingo). Default «Cualquier día · Líder», the web's default. The web's Select prints the code beside each option («Líder en domingo (Sun.Lead)»); here codes appear only with «Mostrar notación del solver».
- «SE LEE ASÍ»: the sentence.
- What the pair already has: «Gaby y Rachel no tienen otra regla entre ellas.» or «Ya tienen: … como BGV en ningún servicio». When the choice would duplicate one: «Esa regla ya existe.» and the button is disabled. (Jaime and Hugo carry two rules today, Lead and BGV; this line is how the admin sees that «Líder ni BGV» would say both.)
- «Añadir a mis cambios» · «Cancelar» · footnote «Nada se guarda todavía: después falta «Revisar y guardar».»
- Existing rule: the same sheet filled in, button «Listo», plus «Quitar esta regla» (negative). Changing a person or the place is a removal plus a new rule (§7); the foot says so: «Se quita la regla anterior y se añade esta.»

## 7. S3 — «Cada semana»

- Title «CADA SEMANA», lede «Cada semana debe estar al menos una de estas personas.»
- «PERSONAS · 2 de 12»: the voices as 56 pt rows with a checkbox, ticked first, search on top. Under 2: «Elige al menos dos.» At 12 the rest disable: «Máximo 12.» (The web has no upper limit on screen; the server's is 12.)
- «¿DÓNDE?»: the same grouped single choice; default «En domingo · BGV», the web's.
- «SE LEE ASÍ»: «Hugo o Jaime en BGV de domingo cada semana».
- Buttons and footnote as S2; an existing group adds «Quitar este grupo».

### P — Elegir persona
`TeamCandidateSheet`'s look: search «Buscar por nombre», 56 pt rows with face and name. Only worship members with «Voz» (the web's `voz` filter; the server refuses anyone else). For «+ Añadir» in POR PERSONA two groups: «SIN REGLAS PROPIAS» and «YA TIENEN REGLAS» — tapping one of the second opens their existing sheet, because a person has one card (the web lets you add a second card for the same name, which the server then refuses to edit). Foot: «¿No está? Solo aparecen quienes tienen «Voz» en su Tipo.»

## 8. How every interaction maps to ops

| On screen | Ops derived (per check) |
|---|---|
| Tick / untick in a list; «Todos» / «Ninguno»; «Quitar de la lista» | ONE `pool` per list with the net `add` and `remove` |
| «Nunca le toca» toggle on / off | `never` / `allowAgain` (person, pattern) |
| «+ Añadir una semana» / «Quitar esta semana» | `weekOff` / `weekOn` (person, week, pattern) |
| Change a week row's week or place | `weekOn` (old) + `weekOff` (new) |
| «+ Añadir un número»; change only the number or «según domingos» | `count` (the server updates the one with the same place and limit) |
| Change a count's place or limit | `removeCount` (old place + limit) + `count` (new) |
| «Quitar este número» | `removeCount` |
| «Mes por medio» on / off | `cadence` `alternate: true / false` |
| «Fuera del balance total» on / off | `balance` `exempt: true / false` |
| «Quitar» beside a struck «Holgura» | `balance` `exempt: false` (clears the Holgura) |
| «Quitar todas las reglas de …», or a sheet left with nothing | `removePerson` alone (no per-clause ops) |
| New person | the first add op creates the card; no extra op |
| New pair / «Quitar esta regla» | `notTogether` / `removeNotTogether` WITH its pattern (always sent, so two rules of one pair are never ambiguous) |
| Edit a pair | `removeNotTogether` (old) + `notTogether` (new) |
| New group / «Quitar este grupo» | `together` / `removeTogether` WITH its pattern |
| Edit a group (people or place) | `removeTogether` (old) + `together` (new) |

People are sent as the read gave them: the name the server resolves for a member, or a rule's stored text for one it does not resolve (so an orphaned rule can be removed). The pattern is always `{ day, seat }` from the read's vocabulary (§12).

**The 30-op cap.** The bar shows nothing until 25; from 25: «Te quedan 5 cambios antes de guardar.» At 30 the sheets' «Listo» is disabled with «Llegaste a 30 cambios: guarda estos antes de seguir.»

## 9. The bar, the review sheet, saving (frames 1, 6, 7)

**Bar** (R1 and R2; hidden with no draft). Two lines so the button is a full-width thumb target:
- Line 1: «3 cambios sin guardar», under it the first server line in green with a check («Líder Sábado: + Iker»), «y 2 más»; at the right the undo circle (`arrow.uturn.backward`, 48 pt; tap = undo the last step, hold = menu «Deshacer el último cambio» / «Descartar todos los cambios»).
- Line 2: «Revisar y guardar» (`BrandButtonStyle`).

Bar states:
- **«Revisando…»** with a spinner; the button waits at 40 %.
- **Refused** (the last step): red strip above line 1 with the server's sentence («Mau quedaría con dos números «exactamente» para el mismo lugar; deja uno solo.», «Con estos cambios Auto dejaría de poder correr. …») and two actions: «Deshacer ese cambio» and «Abrir a Mau» (the item the last step touched). Line 1 reads «4 cambios sin guardar · El último no se puede guardar». The button stays disabled until the draft passes. The changed row on the list gets a red rail instead of cyan. Since every step is checked, the culprit is always the last one; after a replay (below) or when the check answers a draft built offline, the strip names no step and offers «Deshacer el último cambio» repeatedly.
- **Check could not run** (no connection): amber «No se pudo revisar.» · «Intentar de nuevo». Editing continues; the button waits.
- **Notes** (never block): amber strip «1 aviso · Lia tiene «Mes por medio» pero no está en Líder Domingo…», expandable as in `MonthEditBar`.
- **Everything is a no-op** («Ya estaba así»): «Nada que guardar» and the server's sentences in dim; the button is disabled.

**S4 «GUARDAR REGLAS»** (the pattern of `MonthConfirmSheet`). Opening it re-checks if the last answer is older than 25 minutes or the draft moved; otherwise it shows the answer it has.
- Eyebrow «3 cambios», title «GUARDAR REGLAS».
- **«LISTAS · n»**: one line per list change, the list as the label, «+ Iker» / «− Tavo», and the effect under it in the server's words («Empieza a poder: líder sábado», «No cambia nada: ya está en Líder Domingo, que también dirige sábados»).
- **«REGLAS · n»**: per line a small label and the text — «NUEVA REGLA» (green), «SE QUITA» (red, struck), «CAMBIA · Gaby» with the old sentence struck and dim above the new one, the clauses that differ highlighted. The label and the highlight are decoration over the server's own line; if a line does not match a known prefix it is shown verbatim.
- **«YA ESTABA ASÍ · n»** (dim), only if any.
- **«AVISOS · n»** (amber), the server's notes; with none: «Ninguno. Auto puede correr con estas reglas.»
- **«PROBLEMAS QUE LAS REGLAS YA TENÍAN · n»** (amber), only if any, with «No los causan estos cambios, y guardar no los arregla.» They do not block.
- **«A QUIÉN LE LLEGA»**: «A nadie se le avisa. Valen desde el próximo Auto y para todos los administradores.»
- «Guardar reglas» · «Seguir editando» · footnote «Se revisa otra vez al guardar; si alguien más cambió las reglas mientras tanto, te lo decimos.»

**Saving:** button → spinner «Guardando…»; the sheet cannot be dismissed.

**Results**
- Saved: sheet closes, the list re-reads, toast «Reglas guardadas».
- **The rules changed underneath** (the save or a check says so): the sheet closes, the phone re-reads, replays the draft on the new rules, checks, and shows an amber strip on R1: «Las reglas cambiaron mientras editabas.» · «Cargamos las nuevas y repetimos tus 3 cambios encima. Revísalos otra vez antes de guardar.» · «Revisar de nuevo» / «Descartar mis cambios». A draft item that no longer applies (its card or pair is gone) comes back from the check as a refusal or «Ya estaba así» and is shown as such; nothing is dropped silently.
- **The check expired** (30 min): invisible when the re-check gives the same lines (the phone re-checks and saves). If the lines differ: «La revisión venció y algo cambió. Mira los cambios otra vez.» and S4 redraws.
- Refused at save: the server's sentence in a red strip inside S4; «Seguir editando».
- Unknown outcome (connection lost mid-save): «No sabemos si se guardó.» · «Comprobar» re-reads and re-checks: all «Ya estaba así» → «Sí se guardó.»; otherwise the draft is still there to save.

**«···» on R1:** «Mostrar notación del solver» (switch, off on every visit, as the web) and «Volver a cargar» (with a draft: «Se repiten tus 3 cambios sobre las reglas nuevas.»).

## 10. Warnings that exist before any edit

All of them come from the read; the phone computes none.

| Web | Phone |
|---|---|
| Tipo-mismatch banner under the pools, «Quitar del pool» | «ATENCIÓN» row on R1 («1 persona en una lista sin el Tipo que pide») → R2 on that list, where the strip and «Quitar de la lista» are (§4). The list's row on R1 carries an amber dot. |
| «Mes por medio fuera de Líderes Domingo» | «ATENCIÓN» row with the server's sentence → the person's sheet; the same sentence on R2 · Líder Domingo and, amber, inside S1's «DOMINGOS». |
| «Nombre ambiguo…» / «Nombre no reconocido en Alabanza» chip on a «Mes por medio» card | The same `warn` chip on the card and at the top of S1. |
| Two «exactamente» for one place (card message, save refused) | The web's message in red on the card and in S1; «ATENCIÓN» row «Mau tiene dos números «exactamente» para el mismo lugar». |
| A struck «Holgura N» + note + «quitar» | The struck chip and its note on the card; the «Quitar» row in S1 (§5.5). |
| (Auto refuses at run time) | «ATENCIÓN» row «Auto no puede correr» with the server's sentence(s) — the same list the check returns as problems the rules already had — so the admin sees it before editing, not at save. |

«Mostrar notación del solver»: each chip gains its notation in monospace after the sentence (`!Sat.*`, `Sun.Lead == 2`, `fairness_exempt`); pair and group rows gain a second monospace line («Lucía ≠ Lia en Sun.Lead», «Hugo, Jaime en Sun.BGV c/sem»); S2/S3/S1a place choices gain the code. Off by default; the long-press popover (§3) shows one notation without the switch.

## 11. Haptics and motion

- Toggle, tick, segment, stepper tick: `selection`.
- «Listo» / «Añadir a mis cambios»: light impact. Undo: light impact.
- Check refused: `warning` notification, once, when the strip appears. Saved: `success`. Save failed: `error`.
- A changed row's rail and pill fade in (0.25 s snappy, as `MonthEditBar`); a removed row dims in place. With Reduce Motion: no slide, opacity only.

## 12. Accessibility

- **Dynamic Type:** every text uses the `relativeTo:` fonts. Chips wrap in a flow layout; from `accessibility1` up they become one per line at full width. The three-column toggle grids fall to two columns at `xxLarge` and one at accessibility sizes. Face stacks drop to the count only («11 personas»). The 56 pt stepper digit caps at `accessibility2`. The bar's summary may take three lines; the button never shrinks below 50 pt.
- **VoiceOver:**
  - A card is one element: «Gaby. 5 reglas: Nunca en sábado; No coro en domingo; Semana 3 libre, nueva; Domingos: al menos 2 al mes; Líder en domingo: al menos 1 al mes. Con cambios sin guardar.» Hint «Toca dos veces para cambiar sus reglas.»
  - A struck chip reads «Holgura 2, Auto ya no la usa»; a removed one «Se quita: …». A draft mark is always spoken («sin guardar»), never colour alone.
  - Pair and group rows read the full sentence (connectives included); custom actions «Editar», «Quitar».
  - Toggles: «Sábado, día completo, nunca le toca: activado». Checkbox rows: «Iker, hoy en Soporte, no está en Líder Sábado».
  - Stepper is an adjustable element («2 veces al mes»).
  - Section titles are headers with their count («Por persona, 11»). The bar is announced when it appears and on each check result («3 cambios sin guardar», «El último cambio no se puede guardar: …»).
- **Targets:** rows ≥ 56 pt, toggles 46 pt high and ≥ 100 pt wide, «+ Añadir», «Deshacer», «Quitar de la lista» ≥ 44 pt, undo circle 48 pt. Chips are never targets; the row is.
- **Contrast / colour:** tones are the `BS` roles in both themes. Green stays «quien entra» (as `TeamFace.entering`), rose is not used, violet only as the «y» between two faces.
- Form fields (the three searches) are 16 pt.

## 13. Diferencias con la web

What the phone cannot do, because the edit-by-parts ops cannot express it:
1. **Set or change a «Holgura» value.** It can only be removed (`balance` off). The web offers it only on a card that already has one; none exists today and Auto ignores it.
2. **Rename a card to another person** (the web's «Persona» select while editing). On the phone: remove the card and add the other person.
3. **Two counts with the same place and the same limit on one card.** The ops key a count by place + limit; the web's form allows the duplicate. A card that already has such a pair cannot be edited from the phone («únelas en /admin → Reglas» is the server's refusal; the phone shows it).
4. **Add anything to the card of someone without «Voz» or whose name the roster does not resolve.** The web's form can still add a clause to such a card; the server refuses an add by parts. Removing works.
5. **Edit a pair or a group in place.** It is a removal plus a new rule: it gets a new id, moves to the end of its list, and the confirmation shows two lines.
6. **More than 30 net changes in one save.**
7. **Remove from a list someone who has left Alabanza** (not in the roster). The web cannot either; Auto ignores the stale entry.

What the phone deliberately does differently:
8. Words: «Quién puede» for «Grupos del solver», «lista» for «pool», «Nunca le toca» for «Excluir de», «Veces al mes» for «Topes», «Semanas libres» for «Semanas excluidas», «Fuera del balance total» for «Exenta», «No coinciden» for «≠ Conflicto», «Cada semana» for «≥1 Presencia». Rule sentences are unchanged (`ruleCopy.ts`).
9. One card per person: adding someone who has a card opens it.
10. An emptied card is removed, not kept.
11. Number ranges are the server's (0–31, «menos» 0–5); the web's inputs stop at 10 and 4.
12. A group is capped at 12 on screen.
13. The lists are never read-only here. In «Generar mes» the web locks the checkboxes when every month of the horizon already has its eligibility record; this screen has no horizon, so it edits and says «Un mes que ya tiene guardado su registro de equidad conserva sus listas como estaban.» The server's note about «Fuera del balance» and «Mes por medio» in such a month appears under «AVISOS».
14. The «exactamente» overlap is flagged by the check one step later, not while typing in the form (except the same-place-and-limit case, which S1a catches locally).
15. Notation is on a long-press instead of a hover.
16. A save cannot overwrite another admin's change and does not require a reload-and-retype.

Not in this slice (they sit beside the rules on the web's config step but are not rules): the «Equidad» preview (the phone's is in «Editar mes» → «Equidad · saldo acumulado») and v2's «sin Lead en…» / «Historial» blocks (rollback engine only).

## 14. What the design needs from the doors (for the spec)

- **Read:** the three lists with members (id, name, photo, fits-Tipo), per list the members who could be ticked and those whose Tipo does not fit; the voices roster for the pickers; every card with its chips (`tone`, `text`, `notation`, `note`) AND its clauses in wire form (patterns as `{ day, seat }`, weeks, counts, flags), the person's resolved member or the stored text, and its flags (overlap message, name issue, add-refused reason); pairs and groups with sentence parts (`dim`), notation and wire pattern; the warnings of §10 as sentences with the id of what each names; a revision.
- **Vocabulary in the read:** the eleven patterns, each with `{ day, seat }`, `patternLabel`, the grid group it belongs to, and the three limit words. The phone composes exactly two previews from them («SE LEE ASÍ» in S1a/S1b and in S2/S3). Preferred: a tiny «word this» field in the check, or the read shipping the sentences for all combinations (11 exclusions, 55 weeks; counts and pairs by template). Fallback: a Swift port of `ruleCopy.ts` pinned to a shared fixture, as the fairness golden file is. Either way no sentence on R1 or S4 is composed on the phone.
- **Check:** `lines`, `noops`, `notes`, `existing`, the token — and the rules AS THEY WOULD READ after the edits, in the read's shape, so the list redraws from the server's words with draft marks from a diff by notation. Lines typed (`pool` / `new` / `removed` / `changed` with `before` and `after`) would make S4's labels exact instead of prefix-matched.
- **People on the wire:** member ids would be safer than names (two members can share a first name; the name path refuses with «usa el nombre completo»). If the door keeps names, the read must give, per person, the exact string to send.

## 15. Open questions for Frank

1. Check after every step (proposed) or only on «Revisar y guardar»? Every step costs one request per «Listo» and buys «the last change is the one that broke it».
2. «Quién puede» as the name of the lists section, or keep «Grupos»?
3. Should «Reglas del planeador» also open from inside «Generar mes» (proposed: a link), or only from the Admin tab?
4. An emptied card is removed without asking (proposed), or kept as an empty card like the chat does?
