// The source scanner behind the member private data guards
// (plan 2026-12-16-member-private-data §5 R1 steps 2-3).
//
// WHY an AST and not regexes over the file: GROQ lives in string literals and template literals,
// and the dangerous part is often an interpolation (`${ACCESS_PROJECTION}`) whose text is defined
// in another file. The TypeScript parser gives every literal with its interpolations as separate
// pieces, so the scanner sees exactly what reaches Sanity and exactly what was spliced in.
//
// WHAT A "MEMBER SCOPE" IS. Inside a GROQ text, the places where the current object is a member:
//   - the filter of `*[...]` when it names `teamMembers` by type, or matches a member by
//     `_id == $param` / `_id in $param` (a member read with no type filter), and what follows it:
//     a `{...}` projection, a `.field`, an `| order(...)` before any projection;
//   - after a member reference field's `->`: its `{...}` projection or its `.field` / `field`.
// The guards only judge text inside member scopes, because the same names (`role`, `slug`,
// `email`, `instruments`) are also fields of roles, songs and login events.

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import { MEMBER_FIELDS } from "../../memberPrivateGroq";
import { schema } from "../../../../sanity/schema";

export const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../..");

/** Builders whose output is sanctioned inside a member scope. */
export const SANCTIONED_CALLS = /^(priv|memberFields|privObject)\s*\(/;
export const SANCTIONED_NAMES = new Set(["MEMBER_PHOTO", "MEMBER_IS_MOVED"]);

// ── Schema facts ─────────────────────────────────────────────────────────────

type FieldDef = { name?: string; type?: string; to?: { type: string }[]; of?: FieldDef[]; fields?: FieldDef[] };

function refsMember(def: FieldDef): boolean {
  return def.type === "reference" && (def.to ?? []).some((t) => t.type === "teamMembers");
}

/** Every field name that holds a reference (or an array of references) to `teamMembers`. */
export function memberReferenceFields(): string[] {
  const out = new Set<string>();
  const walk = (defs: FieldDef[] | undefined) => {
    for (const def of defs ?? []) {
      if (def.name && (refsMember(def) || (def.type === "array" && (def.of ?? []).some(refsMember)))) out.add(def.name);
      walk(def.fields);
      walk(def.of);
    }
  };
  for (const type of schema.types as unknown as FieldDef[]) walk(type.fields);
  return [...out].sort();
}

export const MEMBER_FIELD_SET: ReadonlySet<string> = new Set(MEMBER_FIELDS);

// ── Files ────────────────────────────────────────────────────────────────────

export function sourceFiles(roots: readonly string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "__tests__" || name.startsWith(".") || name === "__fixtures__") continue;
      const full = path.join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (/\.(ts|tsx|mjs|js|cjs)$/.test(name) && !/\.(test|spec)\.(ts|tsx|mjs|js)$/.test(name)) out.push(full);
    }
  };
  for (const r of roots) {
    const full = path.join(REPO_ROOT, r);
    try {
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else out.push(full);
    } catch {
      /* absent root */
    }
  }
  return out;
}

export function rel(full: string): string {
  return path.relative(REPO_ROOT, full).split(path.sep).join("/");
}

// ── Literals ─────────────────────────────────────────────────────────────────

/** One string or template literal. `text` has each interpolation replaced by `\u0001<i>\u0002`. */
export interface Literal {
  file: string;
  line: number;
  text: string;
  /** Source of each interpolated expression, in order. */
  holes: string[];
  /** The name of the variable the literal initialises, when it is `const NAME = <literal>`. */
  constName?: string;
}

export function literalsOf(full: string): Literal[] {
  const src = readFileSync(full, "utf8");
  const kind = full.endsWith(".tsx") ? ts.ScriptKind.TSX : /\.(mjs|js|cjs)$/.test(full) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(full, src, ts.ScriptTarget.Latest, true, kind);
  const out: Literal[] = [];
  const file = rel(full);
  const constNameOf = (node: ts.Node): string | undefined => {
    const p = node.parent;
    if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
    return undefined;
  };
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: node.text, holes: [], constName: constNameOf(node) });
    } else if (ts.isTemplateExpression(node)) {
      let text = node.head.text;
      const holes: string[] = [];
      for (const span of node.templateSpans) {
        text += `\u0001${holes.length}\u0002`;
        holes.push(span.expression.getText(sf));
        text += span.literal.text;
      }
      out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text, holes, constName: constNameOf(node) });
      // Interpolated expressions may themselves hold literals.
      for (const span of node.templateSpans) visit(span.expression);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

// ── Member scopes ────────────────────────────────────────────────────────────

const HOLE_RE = /\u0001(\d+)\u0002/g;

/** Index of the bracket closing the one at `open` (which must be one of `[{(`), skipping GROQ strings. */
function matching(text: string, open: number): number {
  const pairs: Record<string, string> = { "[": "]", "{": "}", "(": ")" };
  const stack: string[] = [];
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const q = c;
      i++;
      while (i < text.length && text[i] !== q) {
        if (text[i] === "\\") i++;
        i++;
      }
      continue;
    }
    if (c in pairs) stack.push(pairs[c]);
    else if (c === "]" || c === "}" || c === ")") {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

export interface Scope {
  start: number;
  end: number;
  why: string;
}

const TYPE_FILTER_RE = /_type\s*==\s*["']teamMembers["']|["']teamMembers["']\s*(==\s*_type|in\b)|_type\s+in\s+\[[^\]]*["']teamMembers["']/;
const ID_PARAM_RE = /(^|[^.\w])_id\s*(==|in)\s*\$\w+/;

/**
 * The member scopes of a GROQ text. `idReadsCount` decides whether a bare `_id == $param` read is
 * treated as a member read (callers pass true for files that name `teamMembers` or a member ref).
 */
export function memberScopes(text: string, refFields: readonly string[], idReadsCount: boolean): Scope[] {
  const scopes: Scope[] = [];
  const addAfter = (pos: number, why: string) => {
    // What follows a member read or a dereference: slices, an order() pipe, then a projection or a field.
    let i = pos;
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text[i] === "[") {
        const end = matching(text, i);
        if (end < 0) return;
        // A slice or index ([0], [0..10]); a nested filter would also be member scope.
        scopes.push({ start: i, end, why: `${why} (slice/filter)` });
        i = end + 1;
        continue;
      }
      if (text.startsWith("|", i)) {
        const m = /^\|\s*order\s*\(/.exec(text.slice(i));
        if (m) {
          const open = i + m[0].length - 1;
          const end = matching(text, open);
          if (end < 0) return;
          scopes.push({ start: open, end, why: `${why} (order)` });
          i = end + 1;
          continue;
        }
        return;
      }
      break;
    }
    if (text[i] === "{") {
      const end = matching(text, i);
      if (end >= 0) scopes.push({ start: i, end, why });
      return;
    }
    if (text[i] === "." || /[A-Za-z_\u0001]/.test(text[i] ?? "")) {
      const m = /^\.?\s*([A-Za-z_]\w*|\u0001\d+\u0002)/.exec(text.slice(i));
      if (m) scopes.push({ start: i, end: i + m[0].length, why: `${why} (field)` });
    }
  };

  // Member reads: *[ ... ] whose filter names teamMembers, or matches by an _id param.
  for (let i = text.indexOf("*["); i >= 0; i = text.indexOf("*[", i + 1)) {
    const end = matching(text, i + 1);
    if (end < 0) continue;
    const filter = text.slice(i + 2, end);
    const byType = TYPE_FILTER_RE.test(filter);
    const byId = idReadsCount && ID_PARAM_RE.test(filter) && !/_type\s*==/.test(filter.replace(TYPE_FILTER_RE, ""));
    if (!byType && !byId) continue;
    scopes.push({ start: i + 1, end, why: byType ? "member read filter" : "member read by id" });
    addAfter(end + 1, byType ? "member read" : "member read by id");
  }

  // Dereferences of member reference fields.
  if (refFields.length) {
    const re = new RegExp(`(?<![\\w$])(${refFields.join("|")})\\s*(\\[[^\\]]*\\])?\\s*->`, "g");
    for (let m = re.exec(text); m; m = re.exec(text)) {
      addAfter(m.index + m[0].length, `${m[1]}->`);
    }
    // `REF[]{ ... @-> ... }`: inside a projection over an array of member references, `@` is the reference.
    const arr = new RegExp(`(?<![\\w$])(${refFields.join("|")})\\s*\\[\\s*\\]\\s*\\{`, "g");
    for (let m = arr.exec(text); m; m = arr.exec(text)) {
      const open = m.index + m[0].length - 1;
      const close = matching(text, open);
      if (close < 0) continue;
      const inner = text.slice(open, close);
      for (let k = inner.indexOf("@"); k >= 0; k = inner.indexOf("@", k + 1)) {
        const after = /^@\s*->/.exec(inner.slice(k));
        if (after) addAfter(open + k + after[0].length, `${m[1]}[]{@->}`);
      }
    }
  }
  return scopes;
}

/** Blank GROQ string literals (keys like "member_name": and values like "teamMembers"). */
function blankStrings(s: string): string {
  return s.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (m) => " ".repeat(m.length));
}

export interface Finding {
  file: string;
  line: number;
  what: string;
}

/**
 * Judge one literal: inside each member scope, every member field token, every interpolation that
 * is not a sanctioned builder, every spread and every bare `->` is a finding.
 */
export function judgeLiteral(
  lit: Literal,
  refFields: readonly string[],
  idReadsCount: boolean,
  allowedHole: (hole: string) => boolean,
): Finding[] {
  const out: Finding[] = [];
  const scopes = memberScopes(lit.text, refFields, idReadsCount);
  const seen = new Set<string>();
  const push = (what: string) => {
    if (seen.has(what)) return;
    seen.add(what);
    out.push({ file: lit.file, line: lit.line, what });
  };
  for (const sc of scopes) {
    const raw = lit.text.slice(sc.start, sc.end + 1);
    // Interpolations inside the scope.
    for (const m of raw.matchAll(HOLE_RE)) {
      const hole = lit.holes[Number(m[1])];
      if (!allowedHole(hole)) push(`interpolation \${${hole}} in ${sc.why}`);
    }
    let body = blankStrings(raw.replace(HOLE_RE, (m) => " ".repeat(m.length)));
    // A trailing field after a member read (`*[...][0].email`, `Lead[0]->.alias`) starts with the
    // dot that the token rule below skips as a sub-field; here it IS the member's own field.
    if (sc.why.endsWith("(field)")) body = body.replace(/^\s*\./, " ");
    // Member field tokens not reached through `.` (a sub-field) — `->field` counts.
    for (const m of body.matchAll(/(->\s*|\.\.\.|(?<![\w.$]))([A-Za-z_]\w*)\b/g)) {
      const name = m[2];
      if (!MEMBER_FIELD_SET.has(name)) continue;
      push(`member field \`${name}\` in ${sc.why}`);
    }
    if (/\.\.\.(?!\s*\u0001)/.test(body)) push(`spread {...} in ${sc.why}`);
  }
  // A bare deref of a member reference that returns the whole member document.
  if (refFields.length) {
    const re = new RegExp(`(?<![\\w$])(${refFields.join("|")})\\s*(\\[[^\\]]*\\])?\\s*->(?!\\s*(\\{|_id\\b|\\.\\s*_id\\b|[A-Za-z_]|\\u0001))`, "g");
    for (const m of lit.text.matchAll(re)) push(`bare ${m[1]}-> returns the whole member document`);
  }
  return out;
}
