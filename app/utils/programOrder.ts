// The ONE definition of a Jóvenes program's order (ADR-0104): any step can stand anywhere, whether it is a
// fixed part or a free line.
//
// Frank, 2026-12-27: the welcome belongs before Alabanza and the announcements after Oración. Until then the
// order was the code's: Alabanza, the parts in their table's order, then the free lines. It cannot simply be
// the order of the stored `program`, because two of the steps are not in it: Alabanza is never stored (it is
// that Saturday's setlist) and a part nobody holds yet has no line. So the meeting keeps its order apart, in
// `programOrder`: the steps' names, first to last. Absent: the code's order, as every meeting before this.
//
// A step's name is the `key` it is drawn with: `part-<id>` for Alabanza and the parts, the line's `_key` for a
// free one. In an editor a free line may have no `_key` yet, so there it goes by its place in the form,
// `line-<i>` («ref»); the writer turns refs into names (`storedOrder`).
//
// NEUTRAL: no server, client or Sanity import. The writer, the screens and the apps' body all use it, and the
// phones repeat `moveStep`, `addLineStep` and `removeLineStep` (`native/contract/jovenes-planner-cases.json`).

import { PART_IDS, type PartId } from "./ministryParts";

export const partStepKey = (id: PartId | "alabanza"): string => `part-${id}`;

/** The steps with a fixed name, in the order a meeting runs them when nobody said another. */
export const FIXED_STEPS: readonly string[] = (["alabanza", ...PART_IDS] as const).map(partStepKey);

export const lineRef = (i: number): string => `line-${i}`;

/** The place a free line's ref names, or `null` when it names none. */
export function refLine(ref: string): number | null {
  const m = /^line-(0|[1-9]\d{0,3})$/.exec(ref);
  return m ? Number(m[1]) : null;
}

/** The stored field as a list of names, or `null`: a value that is not a list of texts is no order. */
export function readOrder(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const names = [...new Set(raw.filter((x): x is string => typeof x === "string" && x !== ""))];
  return names.length ? names : null;
}

/**
 * The steps in the meeting's order. `steps` come in the code's order, which is also the answer without an
 * `order`. A name with no step (a line since removed, a part this meeting does not show) is passed over. A step
 * the order does not name still shows: a fixed one right after the one that runs before it, a free line at the
 * end, where a new line has always gone.
 */
export function orderSteps<S extends { key: string }>(steps: readonly S[], order: readonly string[] | null | undefined): S[] {
  if (!order?.length) return [...steps];
  const left = new Map(steps.map((s) => [s.key, s]));
  const out: S[] = [];
  for (const name of order) {
    const step = left.get(name);
    if (!step) continue;
    out.push(step);
    left.delete(name);
  }
  for (const step of steps) {
    if (!left.has(step.key)) continue;
    const at = FIXED_STEPS.indexOf(step.key);
    if (at < 0) {
      out.push(step);
      continue;
    }
    const before = FIXED_STEPS.slice(0, at);
    let i = out.length - 1;
    while (i >= 0 && !before.includes(out[i].key)) i--;
    out.splice(i + 1, 0, step);
  }
  return out;
}

/** Is this the code's own order (the fixed steps as in the table, then the free lines as stored)? Then nothing is stored. */
function isOwnOrder(order: readonly string[], freeKeys: readonly string[]): boolean {
  const rank = (name: string) => {
    const fixed = FIXED_STEPS.indexOf(name);
    return fixed >= 0 ? fixed : FIXED_STEPS.length + freeKeys.indexOf(name);
  };
  return order.every((name, i) => i === 0 || rank(order[i - 1]) < rank(name));
}

/**
 * An editor's order as sent beside its program: refs, each once, a `line-<i>` naming a FREE line of the
 * `program` in the same body. `null`: the body says nothing about the order (an app from before this).
 * `undefined`: refused.
 */
export function parseOrder(raw: unknown, program: ReadonlyArray<{ part: PartId | null }>): string[] | null | undefined {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  for (const ref of raw) {
    if (typeof ref !== "string" || seen.has(ref)) return undefined;
    if (!FIXED_STEPS.includes(ref)) {
      const i = refLine(ref);
      if (i === null || !program[i] || program[i].part) return undefined;
    }
    seen.add(ref);
  }
  return [...seen];
}

/**
 * What a program write stores as `programOrder`; `null` stores none. `lines` is the program as it will be
 * stored, with its final keys; `sent` what `parseOrder` answered; `was` the stored order.
 *
 * With nothing sent, a stored order stays and only follows the lines: a removed one leaves it, and the free
 * lines keep the places free lines had, taken in the program's own sequence, because an app from before this
 * can still move one free line past another and that move must be seen. A new line stands right before the free line
 * that follows it, or last. So the free lines always run as in `program`, and saving the same lines again moves nothing.
 */
export function storedOrder(
  sent: readonly string[] | null,
  lines: ReadonlyArray<{ part: PartId | null; finalKey: string }>,
  was: readonly string[] | null,
): string[] | null {
  const freeKeys = lines.filter((l) => !l.part).map((l) => l.finalKey);
  let order: string[];
  if (sent) {
    order = sent.map((ref) => {
      const i = refLine(ref);
      return i === null ? ref : lines[i].finalKey;
    });
    order = [...order, ...freeKeys.filter((k) => !order.includes(k))];
  } else {
    if (!was) return null;
    const kept = was.filter((name) => FIXED_STEPS.includes(name) || freeKeys.includes(name));
    const places = freeKeys.filter((k) => kept.includes(k));
    order = kept.map((name) => (FIXED_STEPS.includes(name) ? name : (places.shift() as string)));
    // From the last back, so the line after a new one is always placed already.
    for (let i = freeKeys.length - 1; i >= 0; i--) {
      if (order.includes(freeKeys[i])) continue;
      order.splice(i + 1 < freeKeys.length ? order.indexOf(freeKeys[i + 1]) : order.length, 0, freeKeys[i]);
    }
  }
  return isOwnOrder(order, freeKeys) ? null : order;
}

// ── What an editor does with its refs ───────────────────────────────────────

/** The step at `from` goes to stand at `to`; the ones between make room. A place outside the list changes nothing. */
export function moveStep(order: readonly string[], from: number, to: number): string[] {
  const next = [...order];
  if (from === to || !(from in next) || !(to in next)) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** The free line just added to the form at `i` starts as the last step. */
export function addLineStep(order: readonly string[], i: number): string[] {
  return [...order, lineRef(i)];
}

/** The free line at `i` left the form: so does its step, and the lines after it are one place up. */
export function removeLineStep(order: readonly string[], i: number): string[] {
  return order.flatMap((ref) => {
    const n = refLine(ref);
    if (n === null || n < i) return [ref];
    return n === i ? [] : [lineRef(n - 1)];
  });
}
