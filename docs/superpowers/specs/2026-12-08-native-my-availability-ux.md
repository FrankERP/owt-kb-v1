# «Mi disponibilidad» on the iPhone — screen design

> **Changed after Frank's TestFlight look (2026-12-08, spec A15):** the press-and-hold and the drag that marked days are REMOVED (a slide marked days by accident). Sliding only scrolls; a tap opens the day's sheet; «Marcar fechas» (beside «Repetir…» and in «···») marks «Un día» or a «Rango de fechas» («Desde el» / «Hasta el»); the hint reads «Toca un día para marcarlo o verlo. Deslizar solo mueve el calendario.» Where this document describes the hold, the drag or their haptics, A15 wins.

Made with Fable 5.2 on 2026-12-08. No mockup was drawn. This is the screen design only; the slice's spec owns the doors, the wire and the tests, and wins where the two differ. Copy is Spanish and final unless marked. Every colour is a `BS` role from `Theme.swift` (one new role is asked for in §12).

The web screen this brings to the phone is `/me/disponibilidad` (`MyAvailabilityPanel`, `AvailabilityGrid`, `NotePopover`, `useAvailability`): any active member of any ministry marks the days they cannot serve, with an optional reason per day. It is NOT the admin screen «Disponibilidad» (A-M5), which shows who cannot serve and who covers.

## 1. The idea

1. **«Mi» in the name.** The owner opened the admin screen expecting this one. The member screen is titled «MI DISPONIBILIDAD» and every entry to it says «Mi disponibilidad · Los días que no puedes servir». The possessive is the cheapest unambiguous signal and matches the web's «Mi semana». Recommended with it (open question 1): the Admin entry becomes «Disponibilidad del equipo».
2. **Looking never edits; a deliberate gesture does.** The web needed a «Marcar días» mode because a stray click edited. The phone has no mode: a tap opens the day's sheet (nothing changes), a press-and-hold marks.
3. **Nothing is lost.** The phone sends changes and the server merges them, so there is no «tus cambios NO se guardaron»: a failed save keeps every change and one button retries.
4. **A list beside the calendar**: the upcoming marked days with their reasons, removed with a swipe. The web has none.

## 2. Screen map

```
Inicio (every member)            Tu perfil (sheet)
 └─ row «Mi disponibilidad» ─┐    └─ row «Mi disponibilidad» ─┐
                             ▼                                ▼
            M  Mi disponibilidad  (push on Inicio's stack, full screen)
             ├─ lens «Calendario»  M1
             ├─ lens «Lista»       M2
             ├─ S1 Hoja de un día / de varios días   (sheet, medium)
             ├─ S2 «Repetir»                         (sheet, medium→large)
             └─ «···»: Repetir… · Qué significa cada marca · Descartar cambios · Volver a cargar
```

**Entry on Inicio.** A row card directly under the greeting, in all four states of the services read (loading, not in Alabanza, failed, loaded): it does not depend on that read, and some people have only Inicio. Glyph `calendar.badge.minus` on a `BS.availability` wash, «Mi disponibilidad» (`bsBody(16, .semibold)`), chevron. Subtitle:
- count known and above zero: «5 días marcados» in `BS.availability` (one: «1 día marcado»);
- count known and zero: «Sin días marcados» in `inkDim`;
- unknown (not loaded, read failed): «Los días que no puedes servir» in `inkDim`. Never «Sin días marcados» on a guess.
- unsaved changes left on the screen: «3 cambios sin guardar» in `warning`.

**Entry in «Tu perfil».** A row between «Tus ministerios» and «Cerrar sesión», same title and subtitle. It closes the sheet, selects Inicio and pushes M — one presentation, one place for unsaved changes to live.

The Admin tab is not an entry; its row keeps its own glyph and subtitle «Quién no puede y quién lo cubre».

## 3. M — the frame

Pinned: back «‹», title «MI DISPONIBILIDAD» (`bsDisplay`), «···». Under it the lede (`bsBody(17)`, `inkMuted`), live with every edit:
- «**5 días marcados** · el viernes es ensayo» — the count in `BS.availability`; the second half only when the read says so (Alabanza);
- «**Sin días marcados**» (same rule for the second half);
- second line, only when the read says so (Jóvenes), `bsBody(15)` `inkDim`: «Quien planea en Jóvenes ve estos días, sin tu nota.»

Then `BrandSegments`: «Calendario · Lista 5», and a primary row: «Repetir…» (quiet capsule, 44 pt). A visit opens «Calendario» (at accessibility text sizes, «Lista»; §10).

Hint, one line under the segments on «Calendario» (`bsBody(14)`, `inkDim`): «Toca un día para verlo. Mantén presionado para marcarlo; arrastra para marcar varios.»

**Loading** (first read): skeleton of the lede and two month blocks, label «Cargando tu disponibilidad». Segments disabled, no count.

## 4. M1 — «Calendario»

**Twelve months in one vertical scroll**, current month first. Not the web's pages of three: paging hides nine months and forced the web to invent a «shadow month» so a drag could cross a page. A scroll is the phone's native calendar and lets a range cross a month with no trick.

- **Month strip** (pinned under the segments): twelve chips «DIC · ENE · FEB…» (`bsLabel`), the visible month in `ink` with an underline, a 4 pt `BS.availability` dot under a month that has marked days. Tap scrolls to it. It replaces the web's pager.
- **Weekday row** (pinned): «L M M J V S D», Monday first, `bsLabel` `inkDim`.
- **Month header** (sticky per month): «DICIEMBRE» in `bsDisplay(22)`, `BS.sheetTitle`; the year added from the first January on («ENERO 2027»); trailing «2 días» in `BS.availability` when the month has any.

**A day cell** is the full column width (≥ 51 pt on the narrowest phone) by 52 pt; the number sits in a 38 pt circle, service dots under it.

| Day | Drawing |
|---|---|
| plain | number `bsBody(16)` `ink` |
| service dots | up to three 5 pt dots in the read's order: domingo `accent`, sábado `warning`, especial `info`, Jóvenes `inkMuted` |
| today | 1.5 pt `accent` ring, number semibold |
| marked | circle filled `BS.availability` at 18 %, 1 pt ring at 60 %, number in `BS.availability` |
| marked, with reason | the same plus a 6 pt solid `BS.availability` dot at the circle's top-trailing edge |
| marked today | the marked fill inside the `accent` ring |
| unsaved change | the ring is dashed (a mark not yet saved); a removal not yet saved shows a dashed `inkDim` ring on the now-plain day |
| sheet open on it / in a live selection | fill at 40 %, 2 pt ring |
| past | number `inkDim` at 45 %, dots at 45 %; a past marked day keeps a faint ring; not editable |

Days outside the month are blank. **Legend** at the foot of the scroll and in «···» → «Qué significa cada marca»: «No puedo» · «Con razón» · «Sin guardar» · «Hoy» · «Sábado» · «Domingo» · «Especial» · «Jóvenes» (the last only when the read carries such a day).

## 5. Editing: tap looks, hold marks

- **Tap** a day from today on → S1 for that day. Nothing changes until a button in the sheet is pressed. Two taps mark a day, as many as the web inside its mode (click, then «Cerrar»).
- **Press and hold** (0.35 s) a day from today on → haptic, the day lights. **Lift** without moving: that day is marked. **Drag** before lifting: the selection runs in calendar order from the first day to the one under the finger (a run of dates, as on the web, not a rectangle); it auto-scrolls near the top and bottom edges and crosses months. On lifting, every unmarked day of the run is marked and S1 opens for the run, where a reason can be typed or the gesture undone («Quitar estas fechas»). A finger that moves before 0.35 s is a scroll.
- **Without a drag** (VoiceOver, Switch Control, or anyone who never finds the hold): S1 has «Varios días seguidos», which extends the day to a run with a date picker (§6). Every range is reachable by taps alone.
- **Past days:** a tap on a past marked day opens S1 read-only («Este día ya pasó; no se puede cambiar.» and its reason). Other past days do nothing. A hold never starts on a past day and a run never includes one.

Why no «Marcar días» mode: its only job was to protect a casual look. A tap that only opens a sheet does that, and a 0.35 s hold does not happen by accident while scrolling. All edits stay local until «Guardar», as on the web.

## 6. S1 — a day, or several

Medium sheet, the calendar visible above it with the day or run lit. `SheetTitle` eyebrow «NO PUEDO» when marked, «DISPONIBLE» when not; title the date as a sentence: «Sábado 12 de diciembre» / «Del 12 al 15 de diciembre» / «Del 30 de octubre al 1 de noviembre» (the web's `rangeLabel`), with «4 días» beside a run.

- Line of fact (`inkMuted`), from the day's tones: «Hay servicio.» · «Hay reunión de Jóvenes.» · «Hay servicio y reunión de Jóvenes.» For a run: «2 de estos días tienen servicio.» No line when there is none.
- **Not marked:** «No puedo este día» (`BrandButtonStyle`) → marks, the sheet stays and shows the marked form. Under it «Varios días seguidos» (quiet row) → a compact date picker «Hasta el», limited to today…the last day of the twelfth month; choosing a date turns the sheet into the run's sheet with «No puedo estos 4 días».
- **Marked:** the reason field — label «Razón», placeholder «Razón (opcional)…» (the web's, kept), 17 pt, one line growing to three, 200 characters. The keyboard does not open by itself; the sheet rises to large when the field is focused. Then «Quitar esta fecha» / «Quitar estas fechas» (outline, `negative` text) and «Listo».
- **A run's reason:** when every day of the run has the same reason the field shows it; when they differ the field is empty with the placeholder «Varias razones; escribe para reemplazarlas». Typing writes the same reason to every day of the run; leaving the field untouched changes none. (The web shows the first day's reason and overwrites the rest on the first keystroke.)
- Removing drops the reason with the day (as on the web). The sheet closes after «Quitar…».
- Dismissing (swipe, «Listo») keeps what was done; nothing is sent.

## 7. S2 — «Repetir»

Title «REPETIR»; lede «Marca un día de la semana como no disponible durante los próximos 12 meses.» (the web's).

- **«DÍA»** seven chips «L M M J V S D», one selected (opens on domingo, as the web).
- **«CADA»** segments «Semana · 2 semanas · 4 semanas».
- **«A PARTIR DEL»** only for 2 or 4 weeks: chips with the first two (or four) dates of that weekday («13 dic · 20 dic»). The web starts silently on the next such day, so «cada 2 semanas» lands on whichever half today falls in.
- **«RAZÓN»** optional, same field; applied only to the days this «Marcar» newly marks.
- **Preview**, live, in a hairline panel:
  - «Marca **52 domingos**, del 13 de diciembre de 2026 al 5 de diciembre de 2027.» + «3 ya estaban marcados.» when so;
  - «Quitar serie quitaría **7** que hoy están marcados.» (hidden at zero).
- «Marcar 49 días» (`BrandButtonStyle`; the number is the days it adds; disabled with «Ya están todos marcados» at zero) · «Quitar serie» (outline, `negative`; disabled at zero).
- Foot: «Puedes ajustar días sueltos después. Nada se guarda hasta «Guardar».»

Either button closes the sheet and shows an undo toast: «49 días marcados · Deshacer» / «7 días quitados · Deshacer» (6 s). The window is the web's: 365 days from today.

## 8. M2 — «Lista»

The upcoming marked days as the person would say them, grouped under month headers. Consecutive days with the same reason are one row.

```
DICIEMBRE
 12   Sábado 12                         • sábado
      «Boda de mi hermana»
 20   Del 20 al 23 · 4 días             • • domingo, especial
      Sin razón
```

- Row (≥ 56 pt): a date leaf tinted `BS.availability`, the day or run, the tones as dots with their words, the reason in `inkMuted` (or «Sin razón» in `inkDim`), «sin guardar» pill (`warning` hairline) on an unsaved one.
- Tap → S1. **Swipe left → «Quitar»** (full swipe removes) with the toast «Quitado · Deshacer». A run is removed whole.
- Foot: «Días anteriores» (collapsed, read-only): the past marked days of the current month.
- Empty: «No tienes días marcados.» · «Ir al calendario».

## 9. Saving

**The bar** appears only with something to say, pinned above the tab bar (or the home indicator), full width:

| State | Bar |
|---|---|
| unsaved | «**3 cambios** sin guardar» · «Guardar» (`BrandButtonStyle`). The count is days whose end state differs from the stored one (the web's rule): a day marked and unmarked again counts zero |
| saving | «Guardando…» with a spinner; the calendar stays live, and an edit made meanwhile is simply still unsaved afterwards |
| saved | the bar leaves; toast «Guardado»; success haptic |
| refused or failed | «No se pudo guardar.» in `negative` · «Reintentar». Every change is still on screen; the retry sends the same changes plus any made since |
| no connection | «Sin conexión. Tus cambios siguen aquí.» · «Reintentar» |
| answer lost | the phone repeats the same request once by itself (a repeat is harmless); if that fails too: «No pudimos confirmar el guardado.» · «Reintentar» |

An edit clears the error line, as on the web. Days before today are never sent; a pending change whose day became past at midnight is dropped: «1 cambio era de un día que ya pasó.»

**Merge notice.** When the answer's stored days differ from what the phone expected (its last read plus its changes), the save still succeeded. Instead of the toast, a calm strip under the segments (accent rail, `inkMuted`, no red): «Guardado. Además cambiaron 2 días desde otro lugar: 14 y 21 de diciembre.» · «Entendido». Those days pulse once. The screen adopts the answer.

**Re-reads.** On return to the foreground and on pull to refresh the screen re-reads; stored days are replaced, pending changes stay on top, and a pending change the store already matches leaves the count. Other days that moved get the strip without «Guardado.».

**Leaving with unsaved changes.** Back, the back swipe and the profile row's reselection ask first: «Tienes 3 cambios sin guardar» · «Guardar y salir» · «Descartar cambios» (destructive) · «Seguir editando». «Guardar y salir» leaves only after a good answer. «···» → «Descartar cambios» discards without leaving (confirmed once). Switching tabs or backgrounding keeps the changes; Inicio's row says «3 cambios sin guardar».

**The read failed.** Everything under the header is replaced — no segments, no months, no count: «SIN DATOS» (display caps, `negative`) · «No se pudo cargar tu disponibilidad. No sabemos qué días tienes marcados.» · «Reintentar». An empty calendar is never drawn in its place.

**A refresh failed after a good read.** The content stays, with an amber strip: «No se pudo actualizar. Lo que ves es de las 10:42.» · «Reintentar». Editing and saving stay available: changes are applied on the freshest stored days whatever the phone last saw.

## 10. Haptics, motion, accessibility

- **Haptics:** hold armed — `impact(.medium)`; each day the drag adds or drops — `selection`; mark or remove from a sheet, swipe remove — `impact(.light)`; saved — `success`; save failed — `error`; merge strip — none.
- **Motion:** a marked day's fill scales in from 0.8 (0.18 s); a removal fades. Reduce Motion: opacity only, no pulse.
- **VoiceOver:** a day is a button: «sábado 12 de diciembre, no disponible, hay servicio, con nota» — the web's label and order («, hay reunión de Jóvenes» likewise), plus «, sin guardar» and «, hoy»; a past day adds «, ya pasó» and is dimmed. Custom actions: «Marcar como no disponible» / «Quitar esta fecha», «Escribir la razón», «Marcar varios días». Month headers are headings with their count. The lede, the bar and each strip are announced when they change. The month strip is one adjustable element («Mes: diciembre»).
- **Dynamic Type:** all text uses the `relativeTo:` fonts. The grid's numbers stop growing at `xxxLarge` (seven columns cannot hold more); from the accessibility sizes the screen opens on «Lista», which grows without limit, and S1's buttons stack.
- **Targets:** every cell ≥ 51 × 52 pt; buttons ≥ 44 pt; the reason field is 17 pt.
- **Colour is never alone:** marked is a filled ring, a reason a dot, unsaved a dashed ring; tones have words in S1, «Lista» and the legend.

## 11. Differences from the web, and why

1. **Title «Mi disponibilidad»**: the phone also has the admin screen «Disponibilidad», and the owner confused them.
2. **No «Marcar días» mode**: tap looks, hold marks. Same protection, one state fewer.
3. **A vertical scroll with a month strip**, not pages of three months.
4. **A sheet**, not an anchored popover (the keyboard moves it on a phone); it also says whether the day has a service.
5. **A range without a drag** («Varios días seguidos»), for assistive technology.
6. **A run's reason is not overwritten by opening it.**
7. **«Repetir»** previews its count and dates, chooses the first day of a 2- or 4-week series, takes a reason, and can be undone.
8. **«Lista»**, with swipe removal: new.
9. **Unsaved days are drawn** (dashed ring), not only counted.
10. **No conflict that discards edits**: changes merge on the server; a difference is reported after a successful save.
11. **A lost answer is retried**, and a failure shows no error code.
12. **Leaving asks, with «Guardar y salir»** (web: the browser's prompt, only on closing the tab).
13. **The count is on Inicio and in the profile.**

Nothing the web screen does is missing.

## 12. What the design needs (for the spec)

- **`BS.availability`**: the web's orange (`--availability-fg`, dark 249 115 22 / light 234 88 12). `BS.warning` cannot stand in: it is Saturday's tone and would make a marked day and a Saturday dot the same colour.
- A **count of upcoming marked days** Inicio can get cheaply (a field on a read it already makes), able to answer «unknown».
- From the read, beyond the decided facts: its time (for «Lo que ves es de las 10:42»), and the last day of the window.
- From the save: ideally the days that differ from what the request expected, already listed.

## 13. Open questions for Frank

1. Rename the Admin entry to «Disponibilidad del equipo» (proposed)?
2. Hold marks at once (proposed), or should a hold only select and the sheet confirm?
3. Should unsaved changes survive closing the app (proposed: no)?
