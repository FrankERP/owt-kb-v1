// app/components/admin/instrumentRules.ts
//
// Instrument rules by weekend day (ADR-0103): how many people an instrument takes on a
// Saturday or a Sunday, who goes first there, and who never plays it there. This module only
// LOOKS THEM UP; the filler (`instrumentFill.ts`) and the hard-rule gate (`ruleEnforcement.ts`)
// decide what to do with them.
//
// Why they are not patterns (`Sat.Bass`): a pattern is the solver's language, read by the two
// Python solvers, the eligibility record and `rolesOfPattern`. All of them know five voice roles
// and refuse or silently ignore anything else, so an instrument inside a pattern would stop Auto
// in one place and do nothing in another.
//
// A special has no rule here on purpose: «los sábados» is the weekend service, as `Sat.*` is.
//
// Pure and neutral: no React, no "use client", no I/O.

import type { RankMember } from "./candidateRanking";
import {
  resolveToMemberName,
  type GridColumn,
  type InstrumentRule,
  type InstrumentRuleDay,
  type SolverConfig,
} from "./plannerModel";
import { instrumentSeatDef, occupantDeclaresInstrument } from "./seatModel";

/** The seat counts a rule may ask for. The form, the chat and the parser read this pair. */
export const INSTRUMENT_SEATS_MIN = 1;
export const INSTRUMENT_SEATS_MAX = 4;

const ROW_PREFIX = "instrumento:";

/** A weekend column's day; `null` for a special, which no instrument rule reaches. */
export function instrumentDayOf(column: Pick<GridColumn, "type"> | undefined): InstrumentRuleDay | null {
  if (column?.type === "sunday_role") return "Sun";
  if (column?.type === "saturday_role") return "Sat";
  return null;
}

/**
 * The rule for one row on one column, with its position in the config. Compared by the seat id
 * each label derives, so a legacy-spelled row («keys») answers to the «Keys» rule.
 */
export function instrumentRuleFor(
  config: Pick<SolverConfig, "instrumentRules"> | undefined,
  column: Pick<GridColumn, "type"> | undefined,
  rowId: string,
): { rule: InstrumentRule; index: number } | null {
  const day = instrumentDayOf(column);
  if (day === null || !rowId.startsWith(ROW_PREFIX)) return null;
  const seatId = instrumentSeatDef(rowId.slice(ROW_PREFIX.length)).id;
  const rules = config?.instrumentRules ?? [];
  const index = rules.findIndex((r) => r.day === day && instrumentSeatDef(r.instrument).id === seatId);
  return index === -1 ? null : { rule: rules[index], index };
}

/** How many people Auto seats on this row: the rule's number, or one. */
export function instrumentSeatsFor(
  config: Pick<SolverConfig, "instrumentRules"> | undefined,
  column: Pick<GridColumn, "type"> | undefined,
  rowId: string,
): number {
  return instrumentRuleFor(config, column, rowId)?.rule.seats ?? 1;
}

/**
 * The members a list of rule names means, resolved like every other rule name (alias or
 * `member_name`). A name that names nobody is skipped here and reported by `unresolvedRuleNames`.
 */
export function ruleMemberIds(names: readonly string[], members: readonly RankMember[]): Set<string> {
  const out = new Set<string>();
  for (const raw of names) {
    if (!raw.trim()) continue;
    const r = resolveToMemberName(raw, members as RankMember[]);
    if (!("resolved" in r)) continue;
    const member = members.find((m) => m.member_name === r.resolved);
    if (member) out.add(member._id);
  }
  return out;
}

/** Does this rule say anything? One seat, nobody first and nobody barred is what Auto does alone. */
export function isEmptyInstrumentRule(r: Pick<InstrumentRule, "seats" | "first" | "never">): boolean {
  return r.seats === INSTRUMENT_SEATS_MIN && r.first.length === 0 && r.never.length === 0;
}

/** What `instrumentRuleWarnings` reads of a member. The planner's and the rules writer's rosters both fit. */
type WarnMember = { _id: string; member_name?: string; alias?: string; memberType?: string[]; instruments?: string[] };

/**
 * What a rule asks for that the people cannot give, as sentences. Never blocking: Auto leaves the
 * seat empty and marks it either way, this only says so before the month is generated.
 *
 * A `first` person can stop declaring the instrument in Personas long after the rule was saved; the
 * rule then quietly stops doing anything for them, which nothing else on screen would show.
 */
export function instrumentRuleWarnings(rule: InstrumentRule, members: readonly WarnMember[]): string[] {
  const roster = members.map((m) => ({ ...m, member_name: m.member_name ?? "" }));
  const barred = ruleMemberIds(rule.never, roster);
  const players = roster.filter((m) => occupantDeclaresInstrument(m, rule.instrument) && !barred.has(m._id));
  const out: string[] = [];
  for (const name of rule.first) {
    const [id] = ruleMemberIds([name], roster);
    if (id !== undefined && !players.some((m) => m._id === id)) {
      out.push(`${name} no tiene ${rule.instrument} en sus instrumentos (Personas): Auto no puede ponerle ahí.`);
    }
  }
  if (players.length < rule.seats) {
    const who = players.length === 0 ? "nadie más lo toca" : players.length === 1 ? "solo 1 persona lo toca" : `solo ${players.length} personas lo tocan`;
    out.push(
      rule.seats === 1
        ? `Con esta regla, ${who} ese día: Auto dejará el lugar vacío y lo marcará.`
        : `Pide ${rule.seats} personas y ${who} ese día: Auto dejará lugares vacíos y los marcará.`,
    );
  }
  return out;
}
