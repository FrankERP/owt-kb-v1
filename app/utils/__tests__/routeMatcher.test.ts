import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { middlewareRuns, MIDDLEWARE_MATCHER } from "../routeMatcher";

/**
 * Every routable path in `app/`, read off disk: route groups `(x)` dropped and
 * dynamic segments `[slug]` given a concrete value, the way Next.js resolves
 * them. Enumerating the real surface — rather than a hand-kept list — is what
 * makes a future exclusion that quietly opens an extra route fail here.
 */
function appRoutes(): string[] {
  const appDir = join(process.cwd(), "app");
  const routes = new Set<string>(["/"]);
  for (const e of readdirSync(appDir, { recursive: true, withFileTypes: true })) {
    if (!/^(page|route)\.(t|j)sx?$/.test(e.name)) continue;
    const dir = String(e.parentPath ?? (e as unknown as { path: string }).path);
    const segments = join(dir, e.name)
      .slice(appDir.length)
      .replace(/\/(page|route)\.(t|j)sx?$/, "")
      .split("/")
      .filter((s) => s && !/^\(.*\)$/.test(s))
      .map((s) => (s.startsWith("[") ? "sample" : s));
    routes.add("/" + segments.join("/"));
  }
  return [...routes].sort();
}

/**
 * The ONLY routes in `app/` that the auth middleware may leave ungated. Adding
 * to this list is a deliberate, reviewable act — the whole point is that opening
 * a route cannot happen as a side effect of widening a regex.
 */
const PUBLIC_ROUTES = [
  "/android", // the Android APK's page — reads only GitHub's public release file, no session (ADR-0105, publicPagesStatic.test.ts)
  "/android/latest.json", // what the app reads to offer a newer APK — same read, same guard (ADR-0105)
  "/api/app/v1/admin/activity", // native-app API — requireAppSession (manager) first, then a fresh admin read; «Actividad»: readMemberActivity, no member id, email, grant or event id, writes nothing (ADR-0091 N-A1)
  "/api/app/v1/admin/availability", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; the availability panel + overview, people as tokens, waivers sealed (ADR-0091 A-M5, ADR-0079)
  "/api/app/v1/admin/availability/apply", // native-app API — same guard; «Aplicar» through applyAvailabilityFix after reversing tokens and opening the seal (ADR-0091 A-M5, ADR-0079)
  "/api/app/v1/admin/availability/keep", // native-app API — same guard; «Mantener así»/«Deshacer» through setConflictKept (ADR-0091 A-M5, ADR-0079)
  "/api/app/v1/admin/availability/sweep", // native-app API — same guard; «Revisar ahora» through sweepAvailabilityConflicts, acting only on Production (ADR-0091 A-M5, ADR-0079)
  "/api/app/v1/admin/band-copy", // native-app API — same guard; «Copiar la banda» through the web's copyInstrumentsCommit (ADR-0091 N-SV1)
  "/api/app/v1/admin/band-copy/sample", // native-app API — same guard; the band-copy list, admins only (ADR-0091 N-SV1)
  "/api/app/v1/admin/draft-services", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; the upcoming draft services an admin opens «Mensajes del servicio» from, names only (ADR-0091 A-W2 A11)
  "/api/app/v1/admin/fairness", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; «Equidad» of a saved month: the web's ledger read, members as tokens, writes nothing (ADR-0091 A-M3)
  "/api/app/v1/admin/fairness/register", // native-app API — same guard; «Registrar elegibilidad»: the fairness PUT's one writer, the body built on the server (ADR-0091 A-M3)
  "/api/app/v1/admin/month-deletes/check", // native-app API — same guard; «Eliminar» in «Editar mes»: check_service_deletes in process, writes nothing (ADR-0091 A-M3)
  "/api/app/v1/admin/month-deletes/delete", // native-app API — same guard; deletes the checked services through the roles DELETE's one writer, never a past one (ADR-0091 A-M3)
  "/api/app/v1/admin/month-edits/check", // native-app API — same guard; «Editar mes»: the saved-month editor's check in process, stores and sends nothing (ADR-0091 A-M3)
  "/api/app/v1/admin/month-edits/save", // native-app API — same guard; «Guardar» in «Editar mes»: the saved-month editor's save, one service at a time through the roles PATCH's writer (ADR-0091 A-M3)
  "/api/app/v1/admin/month-plans", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; «Generar mes»: solve_month in process, a private proposal, no service written (ADR-0091 A-M1)
  "/api/app/v1/admin/month-plans/apply", // native-app API — same guard; «Crear borradores»: apply_schedule in process, drafts only, nothing sent (ADR-0091 A-M1)
  "/api/app/v1/admin/month-plans/edits/check", // native-app API — same guard; «Editar» on the proposal: the proposal editor's check in process, stores and sends nothing (ADR-0091 A-M2)
  "/api/app/v1/admin/month-plans/edits/save", // native-app API — same guard; «Guardar» on the proposal: the proposal editor's save, a new private version, no service written, nothing sent (ADR-0091 A-M2)
  "/api/app/v1/admin/month-roles", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; «Roles del mes»: one month's services with who serves, drafts included and marked, names only, writes nothing (2026-12-26)
  "/api/app/v1/admin/month-services", // native-app API — same guard; «+ Nuevo servicio» in «Editar mes»: create_service in process, an empty draft (ADR-0091 A-M3)
  "/api/app/v1/admin/month-swaps", // native-app API — same guard; «Intercambiar» in «Editar mes»: the swap's one writer, both services of the month (ADR-0091 A-M3)
  "/api/app/v1/admin/people", // native-app API — requireAppSession (super-admin) first, then a fresh super-admin read; «Personas» list and create (create steps up), tokens not ids (ADR-0091 N-PE1)
  "/api/app/v1/admin/people/sample", // native-app API — same guard; edit (access fields step up) and delete (steps up) through memberCommit (ADR-0091 N-PE1)
  "/api/app/v1/admin/people/sample/access", // native-app API — same guard + step-up; setMemberDisabled (ADR-0091 N-PE1)
  "/api/app/v1/admin/people/sample/app-sessions/revoke", // native-app API — same guard; revokeAllAppGrants on this origin, never your own (ADR-0091 N-PE1)
  "/api/app/v1/admin/people/sample/password", // native-app API — same guard + step-up; setMemberPasswordAsAdmin (ADR-0091 N-PE1)
  "/api/app/v1/admin/people/sample/photo", // native-app API — same guard; setMemberPhoto after the type pin (ADR-0091 N-PE1)
  "/api/app/v1/admin/proposal-messages/sample", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; an admin writes in a proposal's thread through the web's one writer (ADR-0091 A-W1)
  "/api/app/v1/admin/proposals", // native-app API — requireAppSession (manager, not content-editor) first; the admin's proposal list (ADR-0091 A-W1)
  "/api/app/v1/admin/proposals/sample", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; an admin decides on a proposal through the web's one writer (ADR-0091 A-W1)
  "/api/app/v1/admin/publication/sample", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; one service's publish verdict, team and revision, names only (ADR-0091 A-W3)
  "/api/app/v1/admin/publication/sample/publish", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; publishes one service through the web's one writer (ADR-0091 A-W3)
  "/api/app/v1/admin/publication/sample/unpublish", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; unpublishes one service through the web's one writer (ADR-0091 A-W3)
  "/api/app/v1/admin/rules", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; the planner rules as the phone draws them, people as keyed tokens (ADR-0091 A-M4)
  "/api/app/v1/admin/rules/check", // native-app API — same guard; judges an edit list through the chat's checkRuleEdits, mints the save token (ADR-0091 A-M4, ADR-0084)
  "/api/app/v1/admin/rules/save", // native-app API — same guard; saves only the checked edit list through saveRuleEdits (ADR-0091 A-M4, ADR-0084)
  "/api/app/v1/admin/service-integrity", // native-app API — same guard; «Datos de servicios», read-only (ADR-0091 N-SV1)
  "/api/app/v1/admin/service-threads/sample", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; one service's «Mensajes del servicio», names only (ADR-0091 A-W2)
  "/api/app/v1/admin/service-threads/sample/messages", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; an admin writes to a service's leads through the web's one writer (ADR-0091 A-W2)
  "/api/app/v1/admin/service-threads/sample/messages/sample", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; an admin edits or deletes their own service-thread message through the web's writers (ADR-0091 A-W2)
  "/api/app/v1/admin/service-threads/sample/pastor-message", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; the service's pastor's message through the web's one writer (ADR-0091 A-W2)
  "/api/app/v1/admin/service-threads/sample/team-notes", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; the live setlist's team note through the web's one writer (ADR-0091 A-W2)
  "/api/app/v1/admin/service-views/sample", // native-app API — requireAppSession (manager) first, then a fresh admin read; «Quién ya lo vio»: serviceViewsRead, seat holders as 16-hex keys, no member id, writes nothing (MA1 D6)
  "/api/app/v1/admin/setlists/sample", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; one service's live setlist read through the web editor's gate, and saved through the web's one writer (ADR-0091 A-W5)
  "/api/app/v1/admin/songs", // native-app API — requireAppSession (manager, incl. content-editor) first, then a fresh access read; creates a song through songSaveCommit (ADR-0091 N-S1)
  "/api/app/v1/admin/songs/catalog", // native-app API — same guard; the editor's authors, tags and slug index (ADR-0091 N-S1)
  "/api/app/v1/admin/songs/sample", // native-app API — same guard; one song's editor read, its by-field save and the admin-only delete, all through songSaveCommit (ADR-0091 N-S1)
  "/api/app/v1/admin/songs/tags", // native-app API — same guard; «Nuevo tema» through the web's ensureTag (ADR-0091 N-S1)
  "/api/app/v1/admin/team-edits/sample/check", // native-app API — requireAppSession (manager, not content-editor) first, then a fresh access read; one service's team edit judged by the saved-month editor, writes nothing (ADR-0091 A-W4)
  "/api/app/v1/admin/team-edits/sample/save", // native-app API — the same guard; one service's change saved by the saved-month editor through editRole (ADR-0091 A-W4)
  "/api/app/v1/admin/year-summary", // native-app API — requireAppSession (manager) first, then a fresh admin read and the yearInReviewTeam rollout; «El equipo en el año»: no member year, no member or song id, writes nothing
  "/api/app/v1/auth/revoke", // native-app sign-out — authenticated by the refresh token itself; 200 either way (ADR-0091)
  "/api/app/v1/auth/token", // native-app token endpoint — a signed code + PKCE or a signed refresh token, no session (ADR-0091)
  "/api/app/v1/jovenes", // native-app API — requireAppSession (Jóvenes member) then the rollout; member-mode read (J1)
  "/api/app/v1/jovenes/classes", // native-app API — requireAppSession (Jóvenes planner) first, wrapped; the classes read and createMinistryEvent (J2b)
  "/api/app/v1/jovenes/classes/book", // native-app API — the same guard, wrapped; one «Nuevo libro» chunk through createMinistryEvent (J2b)
  "/api/app/v1/jovenes/classes/sample", // native-app API — the same guard, wrapped; updateMinistryEvent on a class (J2b)
  "/api/app/v1/jovenes/classes/sample/done", // native-app API — the same guard, wrapped; «Hecho» through updateMinistryEvent (J2b)
  "/api/app/v1/jovenes/classes/sample/shift", // native-app API — the same guard, wrapped; the preview and shiftMinistryLesson (J2b)
  "/api/app/v1/jovenes/classes/sample/swap", // native-app API — the same guard, wrapped; swapMinistryLessons (J2b)
  "/api/app/v1/jovenes/meetings", // native-app API — requireAppSession (Jóvenes planner) first, wrapped; the web's form → createMinistryEvent (J2a)
  "/api/app/v1/jovenes/meetings/sample", // native-app API — the same guard (member for GET, planner for PATCH/DELETE), wrapped; one meeting in the page's mode, updateMinistryEvent, deleteMinistryEvent (J2a)
  "/api/app/v1/jovenes/meetings/sample/parts/sample", // native-app API — the same guard, wrapped; «Mi parte» writer only (J1)
  "/api/app/v1/jovenes/meetings/sample/program", // native-app API — requireAppSession (Jóvenes member) first, wrapped; the program editor's read and updateMinistryEventProgram (J2a)
  "/api/app/v1/jovenes/planner", // native-app API — requireAppSession (Jóvenes planner) then the rollout; the month in editor mode (J2a)
  "/api/app/v1/kids", // native-app API — requireAppSession (Kids member) first; /kids's published Sundays, «Te toca» on the server (K1)
  "/api/app/v1/kids/generate", // native-app API — requireAppSession (Kids manager) first; proposeKidsMonth, read-only (K2)
  "/api/app/v1/kids/pairs", // native-app API — requireAppSession (Kids manager) first, wrapped; a fresh access read, then createKidsPair (K2)
  "/api/app/v1/kids/pairs/sample", // native-app API — the same guard, wrapped; patchKidsPair (K2)
  "/api/app/v1/kids/people/sample/availability", // native-app API — the same guard, wrapped; changes by day through setKidsAvailability (K2)
  "/api/app/v1/kids/planner", // native-app API — requireAppSession (Kids manager) first; the month (drafts via kidsScheduleReads), history, pairs, tokens (K2)
  "/api/app/v1/kids/sundays/sample", // native-app API — the same guard, wrapped; the stale check, then saveKidsSunday (K2)
  "/api/app/v1/me", // native-app API — requireAppSession (bearer + live access + declared level) first (ADR-0091)
  "/api/app/v1/me/activity", // native-app API — requireAppSession (worship member) first; records the caller's OWN day or opened service through memberActivityCommit.ts, 204 always (MA1 D4)
  "/api/app/v1/me/activity-notice", // native-app API — requireAppSession (worship member) first; the caller's OWN one-time notice, read or dismissed through memberActivityCommit.ts (MA1 D8)
  "/api/app/v1/me/app-sessions/sample/revoke", // native-app API — requireAppSession (any active member) first; closes ONE of the caller's OTHER sessions through appGrantRevoke.ts, never its own (N-PF1)
  "/api/app/v1/me/availability", // native-app API — requireAppSession (any active member, own days) first; the POST re-reads access fresh and writes through the web PATCH's writer (M-D1)
  "/api/app/v1/me/calendar-feed", // native-app API — requireAppSession (any active member) first; rotates the caller's OWN feed through calendarFeedCommit.ts (N-PF1)
  "/api/app/v1/me/calendar.ics", // native-app API — requireAppSession (any active member) first; the caller's OWN places in every ministry of theirs as .ics (N-PF1)
  "/api/app/v1/me/delete-account", // native-app API — requireAppSession (any active member) + a sign-in in the last 10 min first; deletes the caller's OWN account through memberSelfDeleteCommit.ts (AD1)
  "/api/app/v1/me/email-prefs", // native-app API — requireAppSession (any active member) first; the caller's OWN five email switches through notifPrefsCommit.ts (N-PF1)
  "/api/app/v1/me/notices", // native-app API — requireAppSession (any active member) first; the caller's OWN avisos on this deployment through memberNoticeCommit.ts, recipients never leave (N-N1)
  "/api/app/v1/me/notices/count", // native-app API — requireAppSession (any active member) first; the caller's OWN unread avisos per ministry through memberNoticeCommit.ts (N-N1)
  "/api/app/v1/me/notices/read", // native-app API — requireAppSession (any active member) first; marks the caller's OWN avisos read through memberNoticeCommit.ts (N-N1)
  "/api/app/v1/me/password", // native-app API — requireAppSession (any active member) + a sign-in in the last 10 min first; the caller's OWN password through memberPasswordCommit.ts (N-PF1)
  "/api/app/v1/me/photo", // native-app API — requireAppSession (any active member) first; the caller's OWN photo through memberPhotoCommit.ts (N-PF1)
  "/api/app/v1/me/profile", // native-app API — requireAppSession (any active member) first, a recent sign-in for a new email; the caller's OWN alias/email through memberCommit.ts (N-PF1)
  "/api/app/v1/me/push-device", // native-app API — requireAppSession (any active member) first; registers or forgets the caller's OWN FCM token through appPushDeviceCommit.ts (N-P1)
  "/api/app/v1/me/push-prefs", // native-app API — requireAppSession (any active member) first; the caller's OWN four push switches through notifPrefsCommit.ts (N-N1)
  "/api/app/v1/me/push-test", // native-app API — requireAppSession (any active member) first; «Probar notificación» to the caller's OWN devices only (N-P1)
  "/api/app/v1/me/settings", // native-app API — requireAppSession (any active member) first; the caller's OWN settings read (N-PF1)
  "/api/app/v1/me/theme", // native-app API — requireAppSession (any active member) first; the caller's OWN theme through themePrefCommit.ts (N-PF1)
  "/api/app/v1/proposal-messages/sample", // native-app API — requireAppSession (worship member) first, then a fresh access read; a Lead writes in a saved proposal's thread through the web's one writer (ADR-0091 W1b)
  "/api/app/v1/proposals", // native-app API — requireAppSession (worship member) first, then a fresh access read; a Lead saves the shared setlist proposal through the web's one writer (ADR-0091 W1)
  "/api/app/v1/proposals/sample", // native-app API — requireAppSession (worship member) first; the proposal editor's read, 404 unless the caller leads the published service (ADR-0091 W1)
  "/api/app/v1/services", // native-app API — requireAppSession (worship member) first; «Próximos servicios» (ADR-0091)
  "/api/app/v1/services/sample/rehearsal", // native-app API — requireAppSession (worship member) first; «Ensayar el setlist»: one published service's mixes in order and its YouTube lists, never an audio address
  "/api/app/v1/songs", // native-app API — requireAppSession (worship member) first; the Biblioteca (ADR-0091)
  "/api/app/v1/songs/key-history", // native-app API — requireAppSession (worship member) first, 404 unless the caller leads the published service; «Ver tonos» for at most 50 songs
  "/api/app/v1/songs/previous-keys", // native-app API — requireAppSession (worship member) first; «Tonos anteriores» for at most 50 songs (ADR-0091 W1)
  "/api/app/v1/songs/sample", // native-app API — requireAppSession (worship member) first; one song (ADR-0091)
  "/api/app/v1/songs/sample/mixes/sample", // native-app API — requireAppSession (worship member) first; where one rehearsal mix's audio lives (ADR-0091)
  "/api/auth/sample", // NextAuth's own catch-all — it IS the login flow
  "/api/calendar/sample/sample/sample", // member calendar feed — HMAC over member id + generation verified with zero I/O before any read; 404 otherwise (ADR-0057)
  "/api/cron/flush-notifications", // Bearer CRON_SECRET, checked in-handler
  "/api/cron/member-private-migration", // Bearer CRON_SECRET (header only, constant time), checked in-handler, then production only; counts and booleans only (plan 2026-12-16-member-private-data §7)
  "/api/cron/mix-audio-migration", // Bearer CRON_SECRET (header only, constant time), checked in-handler, then production only; counts only (ADR-0097)
  "/api/cron/sanity-backup", // Bearer CRON_SECRET, checked in-handler; production only, answers counts (ADR-0098)
  "/api/cron/service-reminders", // Bearer CRON_SECRET, checked in-handler
  "/api/cron/smtp-probe", // Bearer CRON_SECRET, checked in-handler; sends no mail
  "/api/health", // outside uptime monitor — yes or no and nothing else, one cached read (ADR-0100)
  "/api/health/backup", // same, for the nightly backup (ADR-0098, ADR-0100)
  "/api/mcp", // MCP endpoint — every method checks its own OAuth bearer token (grant + live super-admin) before any tool runs (P0 step 9)
  "/api/member-photo/sample", // member photo — HMAC over key + version + expiry verified with zero I/O before any read; 404 otherwise (plan 2026-12-16-member-private-data §5 step 6)
  "/api/oauth/register", // stateless DCR — validates the body itself, no session (P0 step 6)
  "/api/oauth/token", // OAuth token endpoint — a signed code + PKCE or a signed refresh token, no session (P0 step 8)
  "/api/service-readiness-verification/identity", // A3 §4; fails closed with 404
  "/app/callback/android", // inert landing page of the verified Android redirect — renders nothing from the query (ADR-0091)
  "/app/callback/ios", // inert landing page of the verified iOS redirect — renders nothing from the query (ADR-0091)
  "/auth/not-a-member",
  "/auth/signin",
  "/privacidad", // App Store privacy policy URL — fixed text, no reads (app/(public), publicPagesStatic.test.ts)
  "/soporte", // App Store support URL — fixed text, no reads (app/(public), publicPagesStatic.test.ts)
  // The theme gallery: statically prerendered, reads nothing (no Sanity client,
  // no session, no env, no fetch in its runtime import closure), noindex, and
  // carrying only placeholder fixture data. Opened deliberately so an agent that
  // must never enter credentials can verify both themes on the app's real
  // components. Child A2 gated it for tier-and-cost reasons; ADR-0017 supersedes
  // that. THIS ENTRY IS THE DECISION, not an accident — if it appears without an
  // ADR behind it, that is the signal something went wrong.
  "/theme-gallery/sample/sample",
];

describe("auth middleware route matcher", () => {
  it("gates EVERY route in app/ except the reviewed public list", () => {
    const routes = appRoutes();
    expect(routes.length).toBeGreaterThan(20); // the walk really found routes
    expect(routes).toContain("/api/cron/flush-notifications");
    expect(routes).toContain("/studio/sample");

    const ungated = routes.filter((p) => !middlewareRuns(p));
    expect(ungated).toEqual(PUBLIC_ROUTES);
  });

  it("opens the native-app API and the two callback pages, and nothing near them (ADR-0091)", () => {
    for (const p of ["/api/app/v1/me", "/api/app/v1/auth/token", "/api/app/v1/auth/revoke", "/api/app/v1", "/app/callback/ios", "/app/callback/android"]) {
      expect(middlewareRuns(p), p).toBe(false);
    }
    for (const p of [
      "/app/authorize",
      "/app/authorize/submit",
      "/app/callbacks",
      "/app/callback/ios/x",
      "/app/callback/web",
      "/app/callback",
      "/api/app",
      "/api/apps",
      "/api/app/v2/me",
      "/api/app/v1x",
    ]) {
      expect(middlewareRuns(p), p).toBe(true);
    }
  });

  it("opens exactly /privacidad and /soporte, and nothing near them", () => {
    for (const p of ["/privacidad", "/soporte"]) expect(middlewareRuns(p), p).toBe(false);
    for (const p of ["/privacidad/x", "/soporte/x", "/privacidadx", "/soportes", "/api/privacidad", "/me/privacidad"]) {
      expect(middlewareRuns(p), p).toBe(true);
    }
  });

  it("opens exactly /android and /android/latest.json, and nothing near them (ADR-0105)", () => {
    for (const p of ["/android", "/android/latest.json"]) expect(middlewareRuns(p), p).toBe(false);
    for (const p of ["/android/x", "/androids", "/android/latest.jsonx", "/android/latestxjson", "/android/latest.json/x", "/api/android", "/me/android"]) {
      expect(middlewareRuns(p), p).toBe(true);
    }
  });

  it("gates protected app routes", () => {
    for (const p of ["/", "/me", "/schedule", "/admin", "/tag", "/posts/abc", "/studio"]) {
      expect(middlewareRuns(p)).toBe(true);
    }
  });

  it("leaves auth pages and NextAuth API public", () => {
    for (const p of ["/auth/signin", "/auth/not-a-member", "/api/auth/session", "/api/auth/csrf"]) {
      expect(middlewareRuns(p)).toBe(false);
    }
  });

  it("gates /author and its subpaths (regression: bare-`auth` prefix bypass)", () => {
    // The catalog author pages must NOT be treated as public `/auth` routes.
    expect(middlewareRuns("/author")).toBe(true);
    expect(middlewareRuns("/author/hillsong-worship")).toBe(true);
    // Any future top-level route beginning with "auth" stays gated too.
    expect(middlewareRuns("/authorize")).toBe(true);
    expect(middlewareRuns("/authors")).toBe(true);
  });

  it("still protects other /api routes (they carry their own guards too)", () => {
    expect(middlewareRuns("/api/song/123")).toBe(true);
    expect(middlewareRuns("/api/admin/roles")).toBe(true);
  });

  it("lets the cron routes through — they authenticate with CRON_SECRET, not a session", () => {
    // Regression: both were session-gated, so every machine call got a 307 to
    // /api/auth/signin and the handler never ran. The daily Vercel cron (service
    // reminders + the outbox liveness alarm) and layer 1 of the outbox (then
    // GitHub Actions alone, on a sub-hourly schedule) were dead — and layer 1's `curl --fail`
    // ignores 3xx, so it reported green the whole time.
    expect(middlewareRuns("/api/cron/service-reminders")).toBe(false);
    expect(middlewareRuns("/api/cron/flush-notifications")).toBe(false);
  });

  it("gates near-miss /api/cron* paths (the exclusion is anchored, not a bare prefix)", () => {
    expect(middlewareRuns("/api/cronjobs")).toBe(true);
    expect(middlewareRuns("/api/cron-admin")).toBe(true);
    expect(middlewareRuns("/api/crontab/secrets")).toBe(true);
    // Nothing OUTSIDE /api inherits it either.
    expect(middlewareRuns("/cron")).toBe(true);
    expect(middlewareRuns("/cron/service-reminders")).toBe(true);
  });

  it("leaves ONLY the exact A3 verification identity path public", () => {
    // The harness must read the deployment's dataset identity before it has a
    // session (Service Readiness A3 §4). The route itself fails closed with a 404
    // in any ordinary deployment.
    expect(middlewareRuns("/api/service-readiness-verification/identity")).toBe(false);
    // Anchored with `$`: no sibling or child path inherits public reachability.
    expect(middlewareRuns("/api/service-readiness-verification")).toBe(true);
    expect(middlewareRuns("/api/service-readiness-verification/identity/")).toBe(true);
    expect(middlewareRuns("/api/service-readiness-verification/identity/extra")).toBe(true);
    expect(middlewareRuns("/api/service-readiness-verification/reset")).toBe(true);
    expect(middlewareRuns("/api/service-readiness-verification/seed")).toBe(true);
    expect(middlewareRuns("/api/service-readiness-verification/identityX")).toBe(true);
  });

  it("leaves static assets public", () => {
    for (const p of ["/_next/static/chunks/main.js", "/_next/image", "/favicon.ico", "/LogoOasis.png", "/icons/backstage-v2-192.png", "/manifest.webmanifest"]) {
      expect(middlewareRuns(p)).toBe(false);
    }
  });

  it("the cron exclusion changed the gating of NOTHING but /api/cron/*", () => {
    // Differential check against the matcher as it stood before the cron fix
    // (the same string with the one new alternative removed). Every real route
    // in app/ is enumerated from disk, so a future exclusion that quietly opens
    // an admin API or /studio fails here instead of in production.
    const previous = MIDDLEWARE_MATCHER.replace("api/cron(?:/|$)|", "");
    expect(previous, "the cron alternative must be present to remove").not.toBe(MIDDLEWARE_MATCHER);
    const before = new RegExp("^" + previous + "$");

    const changed = appRoutes().filter((p) => before.test(p) !== middlewareRuns(p));
    expect(changed.sort()).toEqual([
      "/api/cron/flush-notifications",
      // The member private data migration (plan 2026-12-16-member-private-data §7): the same
      // in-handler CRON_SECRET check, and it refuses any deployment but production.
      "/api/cron/member-private-migration",
      // The mix audio migration (ADR-0097): the same in-handler check, production only.
      "/api/cron/mix-audio-migration",
      // The nightly backup (ADR-0098): the same in-handler check, production only.
      "/api/cron/sanity-backup",
      "/api/cron/service-reminders",
      // Diagnostic only: connect, greet, AUTH, QUIT. It sends no mail and reads
      // no content, and like its siblings it authenticates with CRON_SECRET
      // itself rather than through the session gate.
      "/api/cron/smtp-probe",
    ]);
    // And the ones that changed became reachable, not the other way round.
    for (const p of changed) expect(middlewareRuns(p)).toBe(false);
  });

  it("keeps /oauth/authorize, /api/oauth/authorize and the discovery handlers gated (I11)", () => {
    // Next's middleware matcher runs on the URL's pathname only — a query
    // string like `/oauth/authorize?x=1` has already been split off by the
    // time this regex ever sees it, so the pathname alone is what's tested.
    for (const p of [
      "/oauth/authorize",
      "/api/oauth/authorize",
      "/api/oauth/discovery/protected-resource",
      "/api/oauth/discovery/authorization-server",
    ]) {
      expect(middlewareRuns(p)).toBe(true);
    }
  });

  it("excludes the MCP route and the exact register/token endpoints, anchored (I11)", () => {
    // The route itself, and anything nested under it, is public — the handler
    // authenticates the bearer token itself.
    expect(middlewareRuns("/api/mcp")).toBe(false);
    expect(middlewareRuns("/api/mcp/")).toBe(false);
    expect(middlewareRuns("/api/mcp/tools/call")).toBe(false);
    // Registration and token exchange authenticate a signed client id / signed
    // code inside the handler, but only at the exact path — anchored with `$`,
    // not a prefix, so no sibling route inherits public reachability.
    expect(middlewareRuns("/api/oauth/register")).toBe(false);
    expect(middlewareRuns("/api/oauth/token")).toBe(false);
    // Near-misses stay gated.
    for (const p of ["/api/mcpx", "/api/oauth/registerx", "/api/oauth/register/x", "/api/oauth/tokens"]) {
      expect(middlewareRuns(p)).toBe(true);
    }
  });

  it("excludes only the one-segment member photo path, anchored (plan 2026-12-16 §5 step 6)", () => {
    for (const p of ["/api/member-photo/abcdefghijklmnopqrstuv"]) {
      expect(middlewareRuns(p)).toBe(false);
    }
    for (const p of ["/api/member-photo", "/api/member-photo/", "/api/member-photo/a/b", "/api/member-photos/a", "/api/me/avatar"]) {
      expect(middlewareRuns(p)).toBe(true);
    }
  });

  it("excludes the member calendar feed, anchored, and keeps its rotate route gated (ADR-0057)", () => {
    for (const p of ["/api/calendar", "/api/calendar/", "/api/calendar/m1/0/abc.ics"]) {
      expect(middlewareRuns(p)).toBe(false);
    }
    for (const p of ["/api/calendarx", "/api/calendar-admin", "/api/me/calendar-feed", "/calendar"]) {
      expect(middlewareRuns(p)).toBe(true);
    }
  });

  it("excludes every /.well-known path, anchored so lookalikes stay gated (I11)", () => {
    // Discovery must be reachable before any login exists. The rewrite
    // destinations behind these paths (app/api/oauth/discovery/*) stay gated —
    // see the previous test — the exclusion only opens the public
    // /.well-known/* request path proxy.ts sees before rewrites run.
    for (const p of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/api/mcp",
      "/.well-known/oauth-authorization-server",
    ]) {
      expect(middlewareRuns(p)).toBe(false);
    }
    for (const p of ["/well-known", "/x.well-known"]) {
      expect(middlewareRuns(p)).toBe(true);
    }
  });

  it("the exported matcher is anchored, not a bare prefix", () => {
    // Guards against a regression back to the vulnerable `(?!auth|…)` form.
    expect(MIDDLEWARE_MATCHER).toContain("auth(?:/|$)");
  });

  it("proxy.ts inlines the exact same matcher (static-analysis sync guard)", () => {
    // Next.js needs a literal matcher in proxy.ts, so it can't import the
    // constant. This asserts the inlined literal never drifts from the tested
    // one — a drift here would silently re-open the login gate. Compared as
    // raw source text (both files escape backslashes identically).
    const root = process.cwd();
    const matcherSrc = readFileSync(join(root, "app/utils/routeMatcher.ts"), "utf8");
    const proxySrc = readFileSync(join(root, "proxy.ts"), "utf8");
    const literal = matcherSrc.match(/MIDDLEWARE_MATCHER\s*=\s*"([^"]*)"/)?.[1];
    expect(literal, "could not extract MIDDLEWARE_MATCHER literal").toBeTruthy();
    expect(proxySrc).toContain(literal!);
  });
});
