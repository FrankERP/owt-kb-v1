// The native app's «Reglas del planeador» doors (A-M4, spec
// `docs/superpowers/specs/2026-12-08-native-rules-design.md`): `GET /api/app/v1/admin/rules` and
// `POST …/rules/check|save`. Everything after each route's own guard (`requireAppSession(request, {
// needs: "manager" })` and the content-editor 403) lives here.
//
// D1 — the phone is the SECOND client of the chat's by-parts pair (`checkRuleEdits` / `saveRuleEdits`,
//   `solverConfigCommit.ts`, ADR-0084), never of the web's whole-document POST: the server applies each
//   edit to the rules as they are now, judges it the way the v3 solver will, and words the lines; the
//   token (the chat's own, `ruleTokens.ts`) binds `{rev, edits, lines}`, so a save writes exactly what
//   the sheet showed, on exactly those rules.
// D2 — who: worship admins and super-admins, as the web panel (ONE fresh access read; the token's level
//   is up to 30 s old). The chat's rule tools stay super-admin only: that boundary is about an agent.
// D4 — the view (`appRules.ts`): names and `pkey`s, never an id; the raw document and the label → token
//   map stay here.
// D5 — a throw from the save after the token key is `unknown`: the write may have landed; the phone
//   settles it by reading again («Comprobar», D6h), never by guessing.
//
// This module imports `solverConfigCommit`, so it is a delivery-capable import for the SR-verification
// scan (`DELIVERY_CAPABLE_IMPORTS`) and one of the writer's pinned callers (`serviceCommitCallers.test.ts`).

import "server-only";

import type { z } from "zod";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { jsonNoStore } from "@/app/appAuth/responses";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import { memberTokenKey } from "@/app/mcp/monthProposals/memberTokens";
import { checkRuleEditsToken, ruleEditsToken, ruleItemIds } from "@/app/mcp/rules/ruleTokens";
import { CHECK_RULE_EDITS_INPUT, SAVE_RULE_EDITS_INPUT, cleanRuleEdits } from "@/app/mcp/tools/rules";
import { RULES_MESSAGE, checkRuleEdits, readRulesForApp, saveRuleEdits } from "@/app/utils/solverConfigCommit";
import { changedCheckBody, refusalAnswer, rulesView, saveBody, unchangedCheckBody, type AppRulesAnswer } from "@/app/utils/appRules";
import type { RuleEdit } from "@/app/utils/ruleEdits";

/** D6f: the chat's NOT_CHECKED / EXPIRED, worded for the phone (no tool names). */
export const APP_NOT_CHECKED = "Estos cambios no son los que se revisaron, o las reglas cambiaron: revísalos otra vez.";
export const APP_EXPIRED = "La revisión venció: revísalos otra vez.";

export interface AppRulesDoorDeps {
  read: typeof readRulesForApp;
  check: typeof checkRuleEdits;
  save: typeof saveRuleEdits;
  tokenKey: () => ReturnType<typeof memberTokenKey>;
  nowS: () => number;
  log: (line: string) => void;
}

export function defaultAppRulesDoorDeps(): AppRulesDoorDeps {
  return {
    read: () => readRulesForApp(),
    check: (edits, ids) => checkRuleEdits(edits, ids),
    save: (edits, ids, opts) => saveRuleEdits(edits, ids, opts),
    tokenKey: () => memberTokenKey(process.env),
    nowS: () => Math.floor(Date.now() / 1000),
    log: (line) => console.info(line),
  };
}

const send = (a: AppRulesAnswer) => jsonNoStore(a.body, a.status);
/** A-M3's `invalidBody` shape (not imported: that module reaches the fairness writer). */
const invalidBody = (issues: string[]) =>
  jsonNoStore({ error: "invalid_request", conflict: false, details: { issues: issues.length ? issues : ["payload"] } }, 400);
const unavailable = () => jsonNoStore({ error: "unavailable" }, 503);

/** The fresh access read every door makes after its guard (D2): a refusal response, or nothing. */
async function freshly(session: AppSession): Promise<Response | null> {
  const fresh = await freshAdminAccess(session.sanityId);
  return fresh.ok ? null : fresh.response;
}

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<{ args: T } | { response: Response }> {
  const read = await readJsonBody(request);
  if ("response" in read) return { response: read.response };
  const parsed = schema.safeParse(read.raw);
  if (!parsed.success) return { response: invalidBody([...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "payload")))]) };
  return { args: parsed.data };
}

// ── GET ──────────────────────────────────────────────────────────────────────

export async function getRules(session: AppSession, deps: AppRulesDoorDeps = defaultAppRulesDoorDeps()): Promise<Response> {
  const refused = await freshly(session);
  if (refused) return refused;
  const key = deps.tokenKey();
  if (!key.ok) return unavailable();
  try {
    const rules = await deps.read();
    if (!rules.present) return jsonNoStore({ present: false }, 200);
    const view = rulesView({ config: rules.config, roster: rules.roster, back: rules.back, existing: rules.existing, key: key.key });
    return jsonNoStore({ present: true, editable: rules.editable, ...(rules.editable ? {} : { message: RULES_MESSAGE.lossy }), rev: rules.rev, view }, 200);
  } catch (err) {
    console.error("[app-rules] read failed", err instanceof Error ? err.message : "unknown");
    return unavailable();
  }
}

// ── POST check ───────────────────────────────────────────────────────────────

export async function checkRules(session: AppSession, request: Request, deps: AppRulesDoorDeps = defaultAppRulesDoorDeps()): Promise<Response> {
  const refused = await freshly(session);
  if (refused) return refused;
  const key = deps.tokenKey();
  if (!key.ok) return unavailable();
  const parsed = await body(request, CHECK_RULE_EDITS_INPUT);
  if ("response" in parsed) return parsed.response;
  const edits = cleanRuleEdits(parsed.args.edits as RuleEdit[]);
  const started = Date.now();
  try {
    const plan = await deps.check(edits, ruleItemIds(key.key, edits));
    deps.log(`[app-rules] check ms=${Date.now() - started} ops=${edits.length} outcome=${plan.ok ? (plan.lines.length ? "ok" : "unchanged") : plan.code}`);
    if (!plan.ok) return send(refusalAnswer(plan));
    if (!plan.lines.length) return jsonNoStore(unchangedCheckBody(plan), 200);
    const token = ruleEditsToken(key.key, { rev: plan.rev, edits, lines: plan.lines }, deps.nowS());
    // A10: `after` carries no `existing`; the GET's stay on screen until a save rereads.
    const after = rulesView({ config: plan.config, roster: plan.roster, back: plan.back, existing: [], key: key.key });
    return jsonNoStore(changedCheckBody(plan, token, after), 200);
  } catch (err) {
    console.error("[app-rules] check failed", err instanceof Error ? err.message : "unknown");
    return unavailable();
  }
}

// ── POST save ────────────────────────────────────────────────────────────────

export async function saveRules(session: AppSession, request: Request, deps: AppRulesDoorDeps = defaultAppRulesDoorDeps()): Promise<Response> {
  const refused = await freshly(session);
  if (refused) return refused;
  const key = deps.tokenKey();
  if (!key.ok) return unavailable();
  const parsed = await body(request, SAVE_RULE_EDITS_INPUT);
  if ("response" in parsed) return parsed.response;
  const edits = cleanRuleEdits(parsed.args.edits as RuleEdit[]);
  const token = parsed.args.token;
  const nowS = deps.nowS();
  const started = Date.now();
  try {
    const outcome = await deps.save(edits, ruleItemIds(key.key, edits), {
      actorId: session.sanityId,
      verify: (rev, lines) => {
        const t = checkRuleEditsToken(key.key, token, { rev, edits, lines }, nowS);
        if (!t.ok) return { code: "not_the_checked", message: APP_NOT_CHECKED };
        return t.expired ? { code: "expired", message: APP_EXPIRED } : null;
      },
    });
    deps.log(`[app-rules] save ms=${Date.now() - started} ops=${edits.length} outcome=${outcome.ok ? (outcome.unchanged ? "unchanged" : "saved") : outcome.code}`);
    if (!outcome.ok) return send(refusalAnswer(outcome));
    return jsonNoStore(saveBody(outcome), 200);
  } catch (err) {
    // D5: past the token key, a throw may have landed the write; only a reread can tell.
    console.error("[app-rules] save failed", err instanceof Error ? err.message : "unknown");
    deps.log(`[app-rules] save ms=${Date.now() - started} ops=${edits.length} outcome=unknown`);
    return jsonNoStore({ error: "unknown" }, 500);
  }
}
