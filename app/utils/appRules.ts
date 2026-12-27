// app/utils/appRules.ts
//
// «Reglas del planeador» on the iPhone (A-M4, spec docs/superpowers/specs/2026-12-08-native-rules-design.md):
// the rules VIEW the phone draws and edits (D4), and the translation of the chat's by-parts check and save
// into the app's answers (D5). Pure: no I/O, no `server-only`, no "use client" (ADR-0028); the doors
// (`appRulesDoor.ts`) do the reads and the token.
//
// Every sentence here is `ruleCopy.ts`'s or the writer's own: the phone composes none (D9). People travel
// as the strings an op sends (`send`, as in the chat) and as `pkey`s — an opaque HMAC of the member id or
// the stored token — never as ids (D4). A `pkey` follows the member, not the label, so a rename or the
// renumbering of id-mode orphan labels never moves a phone's draft key onto another card.

import { createHmac } from "node:crypto";

import { memberFitsPool, LEGACY_PATTERN_ALIASES, type PersonRestriction, type SolverConfig } from "@/app/components/admin/plannerModel";
import {
  CAP_OP_WORD,
  EXCLUSION_PATTERN_ORDER,
  cadenceNameChip,
  conflictNotation,
  conflictSentence,
  instrumentNotation,
  instrumentSentence,
  patternLabel,
  patternPill,
  presenceNotation,
  presenceSentence,
  restrictionChips,
  type RuleChip,
  type RuleSentence,
} from "@/app/components/admin/ruleCopy";
import { instrumentRuleWarnings } from "@/app/components/admin/instrumentRules";
import { exactOverlapCardMessage } from "@/app/components/admin/solverConfigSource";
import { normalizeMinistries } from "@/app/ministries";
import { appAvatarUrl } from "@/app/utils/appServices";
import { displayMemberName } from "@/app/utils/memberRuleNames";
import {
  RULE_DAYS,
  RULE_SEATS,
  addableRulePerson,
  cardsNamingSamePerson,
  poolNameVerdict,
  rulePickerRoster,
  wirePatternCode,
  type RuleDay,
  type RuleLineItem,
  type RuleRosterMember,
  type RuleSeat,
  type WirePattern,
} from "@/app/utils/ruleEdits";
import { CADENCE_OUTSIDE_SENTENCE, cadenceOutsideSundayPool, resolveRulePersonId } from "@/app/utils/sundayCadence";
import { exactCapOverlaps } from "@/app/utils/solverConfigWriteRequest";

// ── Patterns ─────────────────────────────────────────────────────────────────

/** The eleven panel patterns' wire form, by code (the inverse of `wirePatternCode`, total over the eleven). */
export const PATTERN_WIRE: ReadonlyMap<string, WirePattern> = (() => {
  const out = new Map<string, WirePattern>();
  for (const day of RULE_DAYS) {
    for (const seat of RULE_SEATS) {
      const code = wirePatternCode({ day, seat });
      if ((EXCLUSION_PATTERN_ORDER as readonly string[]).includes(code)) out.set(code, { day, seat });
    }
  }
  return out;
})();

/** A stored pattern as `{day, seat}`, after the legacy aliases; `null` = not one of the eleven (D4: locked). */
export function wirePatternOf(code: string): WirePattern | null {
  return PATTERN_WIRE.get(LEGACY_PATTERN_ALIASES.get(code) ?? code) ?? null;
}

const LIMIT_OF: Record<"==" | ">=" | "<=", "exactamente" | "al menos" | "como máximo"> = {
  "==": "exactamente",
  ">=": "al menos",
  "<=": "como máximo",
};

// ── Person keys (D4) ─────────────────────────────────────────────────────────

const PKEY_LABEL = "app-rule-person|";

/** The opaque key of `who` (`id:<memberId>` or `text:<trim+lower>`): 16 chars of base64url HMAC. */
export function personKey(key: Uint8Array, who: string): string {
  return createHmac("sha256", key).update(`${PKEY_LABEL}${who}`, "utf8").digest().toString("base64url").slice(0, 16);
}

/**
 * Who a rule's person text is: the stored token behind its id-mode label (`back`, which also covers a
 * member no longer in Alabanza), else the one worship member it resolves to, else the text itself folded
 * as `cardsOf` folds it (trim + lower case, A3).
 */
export function personWho(text: string, back: ReadonlyMap<string, string>, roster: readonly RuleRosterMember[]): string {
  const token = back.get(text.toLowerCase());
  if (token !== undefined) return `id:${token}`;
  const found = resolveRulePersonId(text, [...roster]);
  if (found.ok) return `id:${found.id}`;
  return `text:${text.trim().toLowerCase()}`;
}

// ── The view (D4) ────────────────────────────────────────────────────────────

export type AppRulePerson = { pkey: string; send: string; name: string; photo: string | null };
export type AppRulePattern = WirePattern & { code: string; label: string; pill: string };
export type AppRuleCount = { pattern: WirePattern; limit: "exactamente" | "al menos" | "como máximo" } & ({ value: number } | { minus: number });

export interface AppRuleCard {
  id: string;
  pkey: string;
  person: string;
  member: { name: string; photo: string | null } | null;
  canAdd: boolean;
  whyNot?: string;
  chips: RuleChip[];
  clauses: {
    never: WirePattern[];
    weeks: Array<{ week: number; pattern: WirePattern }>;
    counts: AppRuleCount[];
    cadence: boolean;
    exempt: boolean;
    slack: number | null;
  };
  /** A clause the phone has no key for (A7): never derive `removePerson`, never offer «Quitar todas». */
  keyless: boolean;
  /** D4: shown, never changed or removed from the phone; the sentence says why. */
  locked: string | null;
  /** Locked for its counts only (two caps with the same place and limit). */
  countsLocked: string | null;
  flags: { overlap?: string; nameIssue?: string };
}

export interface AppRulePair {
  id: string;
  a: AppRulePerson;
  b: AppRulePerson;
  pattern: WirePattern | null;
  sentence: RuleSentence;
  notation: string;
  locked: string | null;
}

export interface AppRuleGroup {
  id: string;
  persons: AppRulePerson[];
  pattern: WirePattern | null;
  sentence: RuleSentence;
  notation: string;
  locked: string | null;
}

/** An instrument rule (ADR-0103): shown on the phone, edited on the web or from the chat. */
export interface AppRuleInstrument {
  id: string;
  sentence: RuleSentence;
  notation: string;
  warnings: string[];
}

export type AppRuleToggle = true | { why: string };

export interface AppRuleList {
  list: "líder domingo" | "líder sábado" | "soporte";
  title: string;
  members: Array<AppRulePerson & { fits: boolean; toggle: AppRuleToggle }>;
  candidates: Array<AppRulePerson & { in: boolean; toggle: AppRuleToggle }>;
  outside: number;
}

export type AppRuleVoice = AppRulePerson & { card: boolean } & ({ addable: true } | { addable: false; why: string });

export interface AppRuleWarning {
  kind: "tipo" | "cadenceOutside" | "nameIssue" | "overlap" | "existing";
  text: string;
  /** What it names: a list (`list:<pool>`), a card (`card:<id>`), or nothing. */
  target: string | null;
}

export interface AppRulesView {
  vocabulary: { patterns: AppRulePattern[]; limits: Array<{ limit: string; op: string; word: string }> };
  lists: AppRuleList[];
  voices: AppRuleVoice[];
  cards: AppRuleCard[];
  pairs: AppRulePair[];
  groups: AppRuleGroup[];
  instruments: AppRuleInstrument[];
  warnings: AppRuleWarning[];
}

export const LOCKED_PATTERN = "Esta regla tiene un lugar que el iPhone no ofrece; cámbiala en la web.";
const POOLS = [
  { field: "sundayLeads", list: "líder domingo", title: "Líder Domingo" },
  { field: "saturdayLeads", list: "líder sábado", title: "Líder Sábado" },
  { field: "support", list: "soporte", title: "Soporte" },
] as const;

type RosterRow = RuleRosterMember & { photoUrl?: string | null };

const isWorship = (m: RuleRosterMember) => normalizeMinistries(m.ministries).includes("worship");
const sings = (m: RuleRosterMember) => (m.memberType ?? []).includes("voz");
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "es");

export interface RulesViewInput {
  config: SolverConfig;
  roster: readonly RuleRosterMember[];
  /** The base's label → stored token (`rulePeopleToNames`). */
  back: ReadonlyMap<string, string>;
  /** Problems the stored rules already have (GET only; A10: `after` carries none). */
  existing: readonly string[];
  /** The HMAC key of the `pkey`s (`memberTokenKey`). */
  key: Uint8Array;
}

export function rulesView(input: RulesViewInput): AppRulesView {
  const { config, back, key } = input;
  const roster = input.roster as readonly RosterRow[];
  // The pickers' people (pool candidates, rule-form voices). AD1 D4: never a deleted account's placeholder;
  // `roster` itself keeps it, so a rule that still names it shows its name.
  const worship = rulePickerRoster(roster).filter(isWorship);
  const byId = new Map(roster.map((m) => [m._id, m]));
  const pkeyOf = (text: string) => personKey(key, personWho(text, back, roster));
  const memberOfWho = (who: string) => (who.startsWith("id:") ? byId.get(who.slice(3)) : undefined);

  /** A person a rule names by text: the face of the member it is, if the roster has them. */
  const personOf = (text: string): AppRulePerson => {
    const who = personWho(text, back, roster);
    const m = memberOfWho(who);
    return { pkey: personKey(key, who), send: text, name: m ? displayMemberName(m) : text, photo: m ? appAvatarUrl(m.photoUrl) : null };
  };
  const memberPerson = (m: RosterRow, send: string): AppRulePerson => ({
    pkey: personKey(key, `id:${m._id}`),
    send,
    name: displayMemberName(m),
    photo: appAvatarUrl(m.photoUrl),
  });

  // Lists.
  const lists: AppRuleList[] = POOLS.map(({ field, list, title }) => {
    const toggle = (m: RosterRow): { send: string; toggle: AppRuleToggle } => {
      const v = poolNameVerdict(m, field, config, roster);
      return v.ok ? { send: v.send, toggle: true } : { send: displayMemberName(m), toggle: { why: v.why } };
    };
    const members = config[field].flatMap((id) => {
      const m = byId.get(id);
      if (!m) return [];
      const t = toggle(m);
      return [{ ...memberPerson(m, t.send), fits: memberFitsPool(m, field), toggle: t.toggle }];
    });
    const candidates = worship
      .filter((m) => memberFitsPool(m, field))
      .map((m) => {
        const t = toggle(m);
        return { ...memberPerson(m, t.send), in: config[field].includes(m._id), toggle: t.toggle };
      });
    return {
      list,
      title,
      members: members.sort(byName),
      candidates: candidates.sort(byName),
      outside: config[field].filter((id) => !byId.has(id)).length,
    };
  });

  // Cards.
  const overlapsByCard = new Map<number, string>();
  for (const o of exactCapOverlaps(config)) {
    for (const at of [o.first.restriction, o.later.restriction]) {
      if (!overlapsByCard.has(at)) overlapsByCard.set(at, exactOverlapCardMessage(o.roles[0] as string));
    }
  }
  const cards: AppRuleCard[] = config.restrictions.map((r, index) => cardView(r, index));
  function cardView(r: PersonRestriction, index: number): AppRuleCard {
    const who = personWho(r.person, back, roster);
    const m = memberOfWho(who);
    const add = m && isWorship(m) ? addableRulePerson(m, roster) : null;
    const never = r.excludedPatterns.map(wirePatternOf);
    const weeks = r.weekExclusions.map((w) => ({ week: w.week, pattern: wirePatternOf(w.pattern) }));
    const counts = r.caps.map((c) => ({ c, pattern: wirePatternOf(c.pattern) }));
    const outsideEleven = never.some((p) => !p) || weeks.some((w) => !w.pattern) || counts.some((c) => !c.pattern);
    const twoCards = cardsNamingSamePerson(config, r.person, roster).length > 1;
    const capKeys = r.caps.map((c) => `${LEGACY_PATTERN_ALIASES.get(c.pattern) ?? c.pattern}|${c.op}`);
    const duplicateCounts = new Set(capKeys).size !== capKeys.length;
    const weekOutOfRange = r.weekExclusions.some((w) => !Number.isInteger(w.week) || w.week < 1 || w.week > 5);
    const nameIssue = (() => {
      if (r.sundayCadence !== "alternate") return undefined;
      const res = resolveRulePersonId(r.person, [...roster]);
      return res.ok ? undefined : cadenceNameChip({ reason: res.reason, n: res.matches.length });
    })();
    const overlap = overlapsByCard.get(index);
    return {
      id: r.id,
      pkey: personKey(key, who),
      person: r.person,
      member: m ? { name: displayMemberName(m), photo: appAvatarUrl(m.photoUrl) } : null,
      canAdd: !!add?.ok,
      ...(add?.ok ? {} : { whyNot: add ? add.why : `«${r.person}» no nombra a nadie de Alabanza que cante.` }),
      chips: restrictionChips(r),
      clauses: {
        never: never.filter((p): p is WirePattern => !!p),
        // A week outside 1–5 is never a clause the phone can key: the card is keyless already, and a
        // week 7 key would only be one more thing the phone cannot send back.
        weeks: weeks.flatMap((w) =>
          w.pattern && Number.isInteger(w.week) && w.week >= 1 && w.week <= 5 ? [{ week: w.week, pattern: w.pattern }] : [],
        ),
        counts: counts.flatMap(({ c, pattern }) =>
          pattern ? [{ pattern, limit: LIMIT_OF[c.op], ...(c.relative ? { minus: c.relOffset } : { value: c.value }) } as AppRuleCount] : [],
        ),
        cadence: r.sundayCadence === "alternate",
        exempt: r.fairness === "exempt",
        slack: r.fairness === "slack" ? r.fairnessSlack : null,
      },
      keyless: duplicateCounts || weekOutOfRange || outsideEleven,
      locked: outsideEleven
        ? LOCKED_PATTERN
        : twoCards
          ? `Dos reglas nombran a ${r.person}; únelas en la web, en Admin → Generar mes → Reglas.`
          : null,
      countsLocked: duplicateCounts ? `${r.person} tiene varias reglas iguales de veces al mes; únelas en la web.` : null,
      flags: { ...(overlap ? { overlap } : {}), ...(nameIssue ? { nameIssue } : {}) },
    };
  }

  const pairs: AppRulePair[] = config.conflicts.map((c) => {
    const pattern = wirePatternOf(c.pattern);
    return {
      id: c.id,
      a: personOf(c.personA),
      b: personOf(c.personB),
      pattern,
      sentence: conflictSentence(c),
      notation: conflictNotation(c),
      locked: pattern ? null : LOCKED_PATTERN,
    };
  });
  const groups: AppRuleGroup[] = config.presence.map((g) => {
    const pattern = wirePatternOf(g.pattern);
    return {
      id: g.id,
      persons: g.persons.map(personOf),
      pattern,
      sentence: presenceSentence(g),
      notation: presenceNotation(g),
      locked: pattern ? null : LOCKED_PATTERN,
    };
  });

  const instruments: AppRuleInstrument[] = (config.instrumentRules ?? []).map((r) => ({
    id: r.id,
    sentence: instrumentSentence(r),
    notation: instrumentNotation(r),
    warnings: instrumentRuleWarnings(r, roster),
  }));

  // Voices (the rule forms' people: worship members who sing).
  const cardKeys = new Set(cards.map((c) => c.pkey));
  const voices: AppRuleVoice[] = worship
    .filter(sings)
    .map((m) => {
      const add = addableRulePerson(m, roster);
      const base = memberPerson(m, add.send);
      return add.ok
        ? { ...base, card: cardKeys.has(base.pkey), addable: true as const }
        : { ...base, card: cardKeys.has(base.pkey), addable: false as const, why: add.why };
    })
    .sort(byName);

  // Warnings: the web's banners, each with what it names.
  const warnings: AppRuleWarning[] = [];
  for (const l of lists) {
    for (const m of l.members) {
      if (!m.fits) warnings.push({ kind: "tipo", text: `${m.name} está en ${l.title} sin el Tipo que pide esa lista.`, target: `list:${l.list}` });
    }
  }
  const cardIdOf = new Map(cards.map((c) => [c.pkey, c.id]));
  for (const x of cadenceOutsideSundayPool(config, [...roster])) {
    const id = cardIdOf.get(personKey(key, `id:${x.id}`));
    warnings.push({ kind: "cadenceOutside", text: CADENCE_OUTSIDE_SENTENCE[x.reason](x.name), target: id ? `card:${id}` : null });
  }
  for (const c of cards) {
    if (c.flags.nameIssue) warnings.push({ kind: "nameIssue", text: `${c.person}: ${c.flags.nameIssue}`, target: `card:${c.id}` });
    if (c.flags.overlap) warnings.push({ kind: "overlap", text: `${c.person}: ${c.flags.overlap}`, target: `card:${c.id}` });
  }
  for (const text of input.existing) warnings.push({ kind: "existing", text, target: null });

  return {
    vocabulary: {
      patterns: EXCLUSION_PATTERN_ORDER.map((code) => ({ ...(PATTERN_WIRE.get(code) as WirePattern), code, label: patternLabel(code), pill: patternPill(code) })),
      limits: (["<=", ">=", "=="] as const).map((op) => ({ limit: LIMIT_OF[op], op, word: CAP_OP_WORD[op] })),
    },
    lists,
    voices,
    cards,
    pairs,
    groups,
    instruments,
    warnings,
  };
}

// ── Answers (D5) ─────────────────────────────────────────────────────────────

/** The plan's refusal codes, as the phone reads them (the message is shown verbatim, never parsed). */
export type AppRulesRefusalCode = "absent" | "lossy" | "edit" | "changed" | "not_the_checked" | "expired";

export type AppRulesAnswer = { status: number; body: Record<string, unknown> };

export function refusalAnswer(r: { status: number; code: AppRulesRefusalCode; message: string }): AppRulesAnswer {
  return { status: r.status, body: { ok: false, code: r.code, message: r.message } };
}

/** D5: a check that would change nothing (no token: there is nothing to save). */
export function unchangedCheckBody(plan: { rev: string; noops: string[]; notes: string[]; existing: string[] }) {
  return { ok: true, unchanged: true, rev: plan.rev, noops: plan.noops, notes: plan.notes, existing: plan.existing };
}

/** D5: a check with lines — typed items (no `lines`), notes, existing problems, the token and `after`. */
export function changedCheckBody(
  plan: { rev: string; items: RuleLineItem[]; noops: string[]; notes: string[]; existing: string[] },
  token: string,
  after: AppRulesView,
) {
  return { ok: true, unchanged: false, rev: plan.rev, items: plan.items, noops: plan.noops, notes: plan.notes, existing: plan.existing, token, after };
}

/** D5: a save that landed (`saved: true`, its items) or changed nothing. */
export function saveBody(outcome: { unchanged: boolean; items: RuleLineItem[] }) {
  return outcome.unchanged ? { ok: true, saved: false } : { ok: true, saved: true, items: outcome.items };
}

export type { RuleDay, RuleSeat, RuleLineItem };
