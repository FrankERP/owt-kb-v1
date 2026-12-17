// Import specifiers that put an outbound transport (push, email, the outbox
// notifier) within reach of a route handler. Substring-matched against a route's
// own source by the SR-verification coverage scan in
// `srVerificationRunContext.test.ts`: a route that imports any of these must wrap
// every request-taking handler in `withVerificationRunContext`.
//
// Shared here, not declared inside that test, so other suites can pin the same
// list without importing a test file (which would register its whole suite a
// second time) or keeping a copy that drifts.
//
// The `*Commit` names are the service domain modules an admin write route
// delegates to after authorization. Those routes import only the domain module,
// never the side-effect helpers the module calls, so without its name here the
// route would silently drop out of the scan. The scan follows no import: a
// delivery-capable module reached only transitively needs its own entry.

export const DELIVERY_CAPABLE_IMPORTS: readonly string[] = [
  "serviceMutationSideEffects",
  "utils/push",
  "utils/email",
  "assignmentEmail",
  "proposalNotify",
  "setlistSaveCommit",
  "proposalSaveCommit",
  // W1b: the lead's proposal-thread message (queues the lead-notes email, pushes on approved).
  "proposalMessageCommit",
  "roleSwapCommit",
  "roleCreateCommit",
  "publishReadyCommit",
  "roleUnpublishCommit",
  // Solver v3 C2 (ADR-0043's rule for every `*Commit`): the eligibility-record writer
  // delivers nothing, but the name puts its route in the run-context scan anyway.
  "fairnessMonthCommit",
  // Admin parity phase 1 (T2.1): the edit and copy writers, extracted from their routes.
  "roleEditCommit",
  "copyInstrumentsCommit",
  // Admin parity phase 2 (T1): the delete writer, extracted from its route.
  "roleDeleteCommit",
  // Admin parity phase 3: the service conversation's writers (ADR-0065).
  "serviceThreadCommit",
  // Admin parity phase 3 (S4): Oasis Kids' writers, extracted from the `/api/kids/*` routes.
  "kidsCommit",
  // Admin parity phase 3 (S1): the proposal-decision writer, extracted from its route.
  "proposalReviewCommit",
  // Admin parity phase 3 (S3): the song writer, extracted from /admin's song and author routes.
  "songSaveCommit",
  // ADR-0079: the availability proposals' writer (its admin email, and «Aplicar» through `editRole`).
  "availabilityFixCommit",
  // ADR-0081: Jóvenes' meetings — the writer sends nothing itself; the name keeps its routes in the scan.
  "ministryEventCommit",
  // ADR-0089: the «Te toca» and music emails a meeting write owes, sent by its routes in `after()`.
  "ministryEventNotify",
  // ADR-0089 (addendum): the reminders 14 and 7 days before a meeting, sent by the daily cron.
  "ministryEventReminder",
  // Admin parity phase 4 (slice M): the people writer, extracted from the members routes and /me.
  "memberCommit",
  // MA1: the private activity record's writer; it sends nothing, the name keeps its routes in the scan.
  "memberActivityCommit",
  // Admin parity phase 4 (slice R): the solver rules writer, extracted from the rules POST; it sends nothing.
  "solverConfigCommit",
  // A-W5: the native app's «Editar setlist» doors call `saveSetlist` from this module, not their route.
  "appSetlistEditDoor",
  // A-M4: the native rules doors' module (imports `solverConfigCommit`).
  "appRulesDoor",
  // N-S1: the native song doors' module (imports `songSaveCommit`); every route importing it is wrapped.
  "appSongEditDoor",
  "appBandCopyDoor",
  // A-M5: the native «Disponibilidad» doors' module (imports `availabilityFixCommit`).
  "appAvailabilityDoor",
  // J2a: the «Planear Jóvenes» write door reaches the meeting writers, whose notices the routes send.
  "appJovenesPlannerDoor",
  "appJovenesClassesDoor",
  // K2: the native Kids write door (imports `kidsCommit`); its four write routes are wrapped.
  "appKidsDoor",
  // M-D1: the member's own-days writer (every `*Commit` module is listed) and the native «Mi disponibilidad»
  // door module that calls it.
  "memberAvailabilityCommit",
  "myAvailabilityDoor",
  // N-PF1: listed because every *Commit must be (F5); none of them sends. Every route importing one —
  // the web's password, photo, notif-prefs and theme routes and the app's /me doors — is wrapped; the
  // calendar-feed web POST stays requestless (the scan accepts it).
  "memberPasswordCommit",
  "memberPhotoCommit",
  // A song's album cover (ADR-0088, 2026-12-10): the admin cover route and the automatic lookup.
  "songCoverCommit",
  "notifPrefsCommit",
  "themePrefCommit",
  "calendarFeedCommit",
  // N-P1: listed because every *Commit must be (F5); it never sends, and the push-device route
  // imports only `appPushDeviceDoor`, so that route stays unwrapped (spec D4). The test door's
  // route imports `appPushTestDoor`, which reaches `utils/push`: that route IS wrapped.
  "appPushDeviceCommit",
  "appPushTestDoor",
  // N-P1 D10/D11.2/A12: the daily cron's push step, the approval's folded pushes and
  // the service-thread notifier (team-message pushes) all reach `utils/push`.
  "reminderPushStep",
  "approvalPush",
  "serviceThreadNotify",
  // N-N1 D5: the avisos' writer (listed because every *Commit must be; it sends nothing). Its three
  // notices doors and the daily cron import it, and all are wrapped.
  "memberNoticeCommit",
  // AD1: the one runtime deleter of `loginEvent` (listed because every *Commit must be; it sends nothing).
  "loginEventCommit",
  "memberSelfDeleteCommit",
];
