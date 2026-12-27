// Every exported GROQ query, parsed (plan 2026-12-16-member-private-data §5 R1 step 12).
//
// WHY THIS EXISTS. ADR-0095 routes member reads through the helpers in `memberPrivateGroq.ts`
// (`priv()`, `memberFields()`, `privObject()`, `MEMBER_PHOTO`, `MEMBER_PHOTO_VALUE`,
// `MEMBER_DATA_DOC_ID`), which splice correlated subqueries into dozens of queries. A splice that
// leaves a stray comma, a missing brace or a `select(` with no `=>` does not fail at build time:
// it fails when Sanity answers 400, and some of these queries only run in crons, the native admin
// doors (`app/api/app/v1/**`) and MCP tools. This test parses every one of them with `groq-js`,
// so a malformed splice fails here, before production.
//
// WHY THE RUNTIME STRING AND NOT THE SOURCE TEXT. The bug this guards against lives in the
// interpolations (`${memberFields([...])}`, `${WORSHIP_MEMBER_GROQ_FILTER}`), whose text is
// written in another file and sometimes computed. So the test IMPORTS each module and parses the
// exported value, or the builder's output for plausible arguments: exactly the string Sanity gets.
//
// WHAT COUNTS AS AN EXPORTED QUERY (the discovery heuristic: TypeScript's parser over git-tracked,
// non-test `.ts`/`.tsx` under `app/`, `auth.ts`, `lib/`). A top-level exported `const`/`let`, or a
// top-level exported NON-async function, that is both:
//   - GROQ-RELATED: it holds a string or template literal with a GROQ mark (`GROQ_MARK`: `*[`, a
//     deref `x->`, `select(`, `defined(`, `coalesce(`, `count(`, `| order(`, `_type ==`, `_id in`,
//     `._ref`, `[]{`, `pt::text`), or names a `memberPrivateGroq` helper, or names another
//     GROQ-related declaration (to a fixpoint; exported names count everywhere, module-private ones
//     in their own file). WHY transitive: `WORSHIP_MEMBER_GROQ_FILTER` is built only from
//     `WORSHIP_AUDIENCE_GROQ_FILTER`, `GRANT_QUERY` from a private store's field, and
//     `solverConfigQuery()` only from `solverConfigPickGroq()`; no literal of theirs is marked.
//   - QUERY-SHAPED: the value (a constant's initializer, a function's `return`s) is a string, a
//     concatenation, a name, a call of a GROQ function or a string method, or an object with a
//     `query` key. WHY: the fixpoint also reaches deps factories, fetcher wrappers and allow-lists
//     that merely NAME a query; their own value is not one, and calling them would do I/O.
// Async functions are fetchers: their query is inline and never leaves the function, so it is not
// an exported query (and calling one would hit the network). Such inline queries are out of scope.
// The marks are deliberately broad. A false positive is cheap (one SKIP line with a reason); a
// missed query is the rot this test exists to stop.
//
// HOW A STRING IS PARSED (the wrapping rule, by the trimmed text's first characters):
//   - `*…` or `[…`                 → a whole query: parsed as is.
//   - `{…`                         → an object: parsed as a projection, `*[_type == "teamMembers"]{…}`.
//                                    An object query (`{ "posts": *[...] }`) is also a valid
//                                    projection, so one rule covers both.
//   - `"key": …` (a quoted key)    → a list of projection entries (`MEMBER_PHOTO`, `memberFields()`):
//                                    `*[_type == "teamMembers"]{ … }`.
//   - anything else                → an expression (`priv()`, a filter, `song->albumArt…`):
//                                    `*[_type == "teamMembers"]{ "value": … }`.
// The wrapper is a member scope on purpose: the helpers' `^._id` then has the member it means.
// `groq-js` parse does not check types or `^` depth, so the wrapper only adds what the grammar
// needs; it cannot make a malformed fragment parse.
//
// PARAMETERS. A builder's own `params` are used as given (so a non-number slice bound fails, as it
// would in Sanity); any other `$name` gets a dummy (`1` where it bounds a slice, which `groq-js`
// demands at parse time, else a string).
//
// COMPLETENESS. Every discovered export must be parsed (a constant, a zero-argument builder, or a
// builder listed in `BUILDER_ARGS`) or listed in `SKIP` with a one-line reason. A new exported
// query that is neither fails the "covered" test, and a table entry that names nothing discovered
// fails the "stale" test, so the tables cannot rot. A query that does not parse is a real bug:
// it goes in `KNOWN_BROKEN` (run as `it.fails`) with a comment until the app code is fixed.
//
// The scan reads `git ls-files`, so a new file is invisible until it is staged (as with the other
// static guards in this folder).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "groq-js";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// WHY: several query modules import `server-only`, which throws outside a React Server build.
vi.mock("server-only", () => ({}));

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ROOTS = ["app", "auth.ts", "lib"];

// ── Discovery ────────────────────────────────────────────────────────────────

const GROQ_MARK =
  /\*\[|[\w\]]->|\bselect\(|\bdefined\(|\bcoalesce\(|\bcount\(|\|\s*order\(|\b_type\s*(==|in)\s|\b_id\s*(==|in)\s|\._ref\b|\[\]\s*\{|pt::text/;

/** The ADR-0095 helpers: referencing one is enough to make a declaration GROQ-related. */
const HELPERS = ["priv", "memberFields", "privObject", "MEMBER_PHOTO", "MEMBER_PHOTO_VALUE", "MEMBER_DATA_DOC_ID", "MEMBER_IS_MOVED"];

/** String methods whose call still yields the GROQ text (`fields.map(...).join(", ")`). */
const STRING_METHODS = new Set(["join", "trim", "replace", "replaceAll", "slice", "concat"]);

interface Found {
  key: string;
  file: string;
  name: string;
  kind: "const" | "builder";
  /** Parameters without a default, `?` or `...`: a builder with none is called with no arguments. */
  required: number;
}

function trackedSources(): string[] {
  const out = execFileSync("git", ["ls-files", "-z", "--", ...ROOTS], { cwd: REPO_ROOT, encoding: "utf8" });
  return out
    .split("\0")
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts"))
    .filter((f) => !/(^|\/)(__tests__|__fixtures__)\//.test(f) && !/\.(test|spec)\.tsx?$/.test(f));
}

function literalText(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => "${}" + s.literal.text).join("");
  return null;
}

/** Whether a subtree holds a GROQ-marked literal, and every identifier it names. */
function scan(root: ts.Node): { marked: boolean; names: Set<string> } {
  const names = new Set<string>();
  let marked = false;
  const walk = (n: ts.Node): void => {
    const text = literalText(n);
    if (text !== null && GROQ_MARK.test(text)) marked = true;
    if (ts.isIdentifier(n)) names.add(n.text);
    ts.forEachChild(n, walk); // WHY a block body: forEachChild stops at the first truthy return.
  };
  walk(root);
  return { marked, names };
}

function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
}

/**
 * Whether an expression can BE a query: a string, a concatenation, a name, a call of a GROQ
 * function or a string method, or an object with a `query` key. Not an object of fetchers, an
 * array of exemptions or a `client.fetch(...)` promise. `groqFns` names the GROQ-related
 * functions in scope; it is read when the fixpoint has settled.
 */
function queryShaped(raw: ts.Expression, groqFns: (name: string) => boolean): boolean {
  const e = unwrap(raw);
  if (literalText(e) !== null || ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) return true;
  if (ts.isBinaryExpression(e)) return e.operatorToken.kind === ts.SyntaxKind.PlusToken;
  if (ts.isConditionalExpression(e)) return queryShaped(e.whenTrue, groqFns) || queryShaped(e.whenFalse, groqFns);
  if (ts.isCallExpression(e)) {
    const callee = unwrap(e.expression);
    if (ts.isIdentifier(callee)) return groqFns(callee.text);
    return ts.isPropertyAccessExpression(callee) && STRING_METHODS.has(callee.name.text);
  }
  if (ts.isObjectLiteralExpression(e)) return e.properties.some((p) => p.name !== undefined && ts.isIdentifier(p.name) && p.name.text === "query");
  return false;
}

/** The expressions a function body returns (its own `return`s, not those of nested functions). */
function returnsOf(body: ts.ConciseBody): ts.Expression[] {
  if (!ts.isBlock(body)) return [body];
  const out: ts.Expression[] = [];
  const walk = (n: ts.Node): void => {
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
    if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
    ts.forEachChild(n, walk);
  };
  ts.forEachChild(body, walk);
  return out;
}

const flags = (n: ts.Node) => ts.getCombinedModifierFlags(n as ts.Declaration);
const requiredOf = (ps: ts.NodeArray<ts.ParameterDeclaration>) =>
  ps.filter((p) => !p.initializer && !p.questionToken && !p.dotDotDotToken).length;

/**
 * Every exported query: a top-level declaration that is GROQ-related (a marked literal, a helper,
 * or another GROQ-related declaration by name, to a fixpoint; exported names count everywhere,
 * module-private ones in their own file) AND query-shaped (see `queryShaped`).
 */
function discover(): Found[] {
  type Decl = Omit<Found, "key"> & { exported: boolean; marked: boolean; names: Set<string>; values: ts.Expression[] };
  const decls: Decl[] = [];
  for (const file of trackedSources()) {
    const src = readFileSync(path.join(REPO_ROOT, file), "utf8");
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    for (const st of sf.statements) {
      const exported = (flags(st) & ts.ModifierFlags.Export) !== 0;
      if (ts.isFunctionDeclaration(st) && st.name && st.body) {
        // WHY async is out: an async function is a fetcher, its query never leaves it.
        if (flags(st) & ts.ModifierFlags.Async) continue;
        decls.push({ file, name: st.name.text, kind: "builder", required: requiredOf(st.parameters), exported, ...scan(st.body), values: returnsOf(st.body) });
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          const init = d.initializer;
          if (!init || !ts.isIdentifier(d.name)) continue;
          if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
            if (flags(init) & ts.ModifierFlags.Async) continue;
            decls.push({ file, name: d.name.text, kind: "builder", required: requiredOf(init.parameters), exported, ...scan(init.body), values: returnsOf(init.body) });
          } else {
            decls.push({ file, name: d.name.text, kind: "const", required: 0, exported, ...scan(init), values: [init] });
          }
        }
      }
    }
  }
  const groq = new Set<Decl>();
  const global = new Set(HELPERS);
  const local = new Map<string, Set<string>>();
  const known = (file: string, name: string) => global.has(name) || (local.get(file)?.has(name) ?? false);
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of decls) {
      if (groq.has(d) || !(d.marked || [...d.names].some((n) => known(d.file, n)))) continue;
      groq.add(d);
      grew = true;
      if (d.exported) global.add(d.name);
      else local.set(d.file, (local.get(d.file) ?? new Set()).add(d.name));
    }
  }
  const groqFn = (file: string) => (name: string) =>
    HELPERS.includes(name) || [...groq].some((d) => d.kind === "builder" && d.name === name && (d.exported || d.file === file));
  return [...groq]
    .filter((d) => d.exported && d.values.some((v) => queryShaped(v, groqFn(d.file))))
    .map(({ file, name, kind, required }) => ({ key: `${file}#${name}`, file, name, kind, required }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

// ── The tables ───────────────────────────────────────────────────────────────

const DAY = "2026-12-20";
const WORSHIP_LEADER = {
  active: true,
  role: "editor",
  ministries: ["worship", "jovenes"],
  managesMinistries: [],
  ministryRoles: [{ ministry: "jovenes", level: "leader", groups: ["otro-nivel"], leaderOf: ["otro-nivel"] }],
};

/**
 * Builders that need arguments: each entry is a list of calls. Arguments are plausible values of
 * the declared types; where a branch changes the text (a nullable id, a boolean arm), both arms
 * are called.
 */
const BUILDER_ARGS: Record<string, unknown[][]> = {
  // serviceReadQueries.ts: the canonical reads behind readiness, the editor, MCP and the doors.
  "app/utils/serviceReadQueries.ts#adminMembersQuery": [[true], [false]],
  "app/utils/serviceReadQueries.ts#appAvailabilityRoleQuery": [["role-1"]],
  "app/utils/serviceReadQueries.ts#appAvailabilityRolesQuery": [[DAY]],
  "app/utils/serviceReadQueries.ts#bandCopyRolesQuery": [["2026-12-01", "2026-12-31"]],
  "app/utils/serviceReadQueries.ts#canonicalMembersByIdsQuery": [[["m1", "m2"]]],
  "app/utils/serviceReadQueries.ts#canonicalProposalByIdQuery": [["proposal-1"]],
  "app/utils/serviceReadQueries.ts#canonicalRoleByIdQuery": [["role-1"]],
  "app/utils/serviceReadQueries.ts#canonicalRolesByIdsQuery": [[["role-1"]]],
  "app/utils/serviceReadQueries.ts#canonicalSetlistsForTargetQuery": [["featuredSongs", DAY]],
  "app/utils/serviceReadQueries.ts#canonicalSetlistsForWeeksQuery": [[[DAY]]],
  "app/utils/serviceReadQueries.ts#canonicalSpecialRolesForDateQuery": [[DAY]],
  "app/utils/serviceReadQueries.ts#canonicalWeekendRolesForTargetQuery": [["sunday_role", DAY]],
  "app/utils/serviceReadQueries.ts#canonicalWeekendRolesInRangeQuery": [["2026-12-01", "2027-01-01"]],
  "app/utils/serviceReadQueries.ts#documentsReferencingRoleQuery": [["role-1"]],
  "app/utils/serviceReadQueries.ts#documentsReferencingRolesQuery": [[["role-1"]]],
  "app/utils/serviceReadQueries.ts#editorRecentSetlistsQuery": [["2026-09-01"]],
  "app/utils/serviceReadQueries.ts#editorSpecialRoleQuery": [["role-1"]],
  "app/utils/serviceReadQueries.ts#editorWeekendSetlistQuery": [["featuredSongs", DAY]],
  "app/utils/serviceReadQueries.ts#fairnessMembersByIdsQuery": [[["m1"]]],
  "app/utils/serviceReadQueries.ts#fairnessMonthsByIdsQuery": [[["fairnessMonth.2026-12"]]],
  "app/utils/serviceReadQueries.ts#fairnessMonthsThroughQuery": [["2026-12"]],
  "app/utils/serviceReadQueries.ts#proposalsForRoleOrDatesQuery": [["role-1", [DAY]], [null, [DAY]]],
  "app/utils/serviceReadQueries.ts#proposalsForRolesOrDatesQuery": [[["role-1"], [DAY]]],
  "app/utils/serviceReadQueries.ts#rawProposalDraftForBaseQuery": [["proposal-1"]],
  "app/utils/serviceReadQueries.ts#rawProposalDraftsForRoleOrDatesQuery": [["role-1", [DAY]], [null, [DAY]]],
  "app/utils/serviceReadQueries.ts#monthRolesQuery": [["2027-01-01", "2027-01-31"]],
  "app/utils/serviceReadQueries.ts#rawProposalDraftsForRolesOrDatesQuery": [[["role-1"], [DAY]]],
  "app/utils/serviceReadQueries.ts#rawRoleDraftForBaseQuery": [["role-1"]],
  "app/utils/serviceReadQueries.ts#rawRoleDraftsForBaseIdsQuery": [[["role-1"]]],
  "app/utils/serviceReadQueries.ts#rawRoleDraftsForTargetQuery": [["sunday_role", DAY]],
  "app/utils/serviceReadQueries.ts#rawSetlistDraftsForWeekQuery": [["featuredSongs", DAY]],
  "app/utils/serviceReadQueries.ts#rawSetlistDraftsForWeeksQuery": [[[DAY]]],
  "app/utils/serviceReadQueries.ts#rawSpecialRoleDraftsForDateQuery": [[DAY]],
  "app/utils/serviceReadQueries.ts#roleCreationReceiptByIdQuery": [["receipt-1"]],
  "app/utils/serviceReadQueries.ts#roleCreationReceiptsForRoleQuery": [["role-1"]],
  "app/utils/serviceReadQueries.ts#roleTargetLocksByIdsQuery": [[["lock-1"]]],
  "app/utils/serviceReadQueries.ts#serviceConversationQuery": [["role-1", "serviceThread.role-1"]],
  "app/utils/serviceReadQueries.ts#serviceCountsInMonths": [[["2026-11", "2026-12"]]],
  "app/utils/serviceReadQueries.ts#upcomingDraftRolesQuery": [[DAY, "2027-01-31"]],
  "app/utils/serviceReadQueries.ts#voiceRolesInRangeQuery": [["2026-12-01", "2027-01-01"]],
  // memberPrivateGroq.ts: the helpers themselves, on the shapes the app passes them.
  "app/utils/memberPrivateGroq.ts#priv": [["member_name"], ["slug.current"], ["_rev"]],
  "app/utils/memberPrivateGroq.ts#memberFields": [[["member_name"]], [["_rev", "member_name", "alias", "unavailableDates"]]],
  "app/utils/memberPrivateGroq.ts#privObject": [[["member_name", "alias", "email"]]],
  // Builders taking a trusted GROQ piece: called with the pieces their callers pass.
  "app/utils/notifyTargets.ts#assignedMemberRefsQuery": [['_type == "sunday_role" && week == $day && published != false']],
  "app/utils/notifyTargets.ts#assignedSeatsByRoleQuery": [["_id in $ids && _type in $types"]],
  "app/utils/memberNoticeCommit.ts#noticesQuery": [["{ _id, ministry, kind, title, body, path, createdAt }"], ["{ _id, ministry, createdAt }"]],
  "app/utils/serviceThread.ts#serviceThreadMessagesOf": [["^._id"]],
  "app/utils/serviceThread.ts#pastorMessageBodyOf": [["^._id"]],
  "app/utils/solverConfigWriteRequest.ts#solverConfigPickGroq": [[], ["{ _id, _rev }"]],
  "app/utils/calendarFeed.ts#calendarFeedQuery": [["mine"], ["all"]],
  "app/utils/ministryEventReads.ts#buildMinistryEventQuery": [
    [WORSHIP_LEADER, { me: "m1", ministry: "jovenes", from: "2026-12-01", to: "2026-12-31", mode: "editor" }],
    [WORSHIP_LEADER, { me: "m1", ministry: "jovenes", from: "2026-12-01", to: "2026-12-31", mode: "member" }],
  ],
  "app/utils/ministryEventReads.ts#buildAnnouncedMeetingsQuery": [["jovenes", [DAY]]],
  // MCP reads.
  "app/mcp/reads/songDetail.ts#songDetailByIdQuery": [["post-1"]],
  "app/mcp/reads/songDetail.ts#songDetailBySlugQuery": [["amazing-grace"]],
  "app/mcp/reads/songTitles.ts#songTitlesQuery": [[["post-1", "post-2"]]],
};

/** Discovered exports that are not parsed, each with why. Keep it small. */
const SKIP: Record<string, string> = {
  "app/utils/roleWriteRequest.ts#seatPersonPatchPath": "returns a JSONMatch patch path for a mutation, not GROQ",
  "app/utils/serviceMutationSideEffects.ts#queuePublishedSetlistNotices":
    "returns an outbox descriptor (ids, no GROQ); found only because it calls canonicalSetlistsForWeeksQuery, parsed above",
};

/**
 * Queries that do not parse today: real bugs, run as `it.fails` until the app code is fixed, so
 * the fix turns this test red and the entry has to go. Each entry: the parse error and the plan.
 */
const KNOWN_BROKEN: Record<string, string> = {};

// ── Parsing ──────────────────────────────────────────────────────────────────

const MEMBER_SCOPE = '*[_type == "teamMembers"]';

/** The query `groq-js` parses for a string, per the wrapping rule in the header. */
function wrapped(text: string): { shape: string; query: string } {
  const t = text.trim();
  if (t.startsWith("*") || t.startsWith("[")) return { shape: "query", query: t };
  if (t.startsWith("{")) return { shape: "projection", query: `${MEMBER_SCOPE}${t}` };
  if (/^"[^"]*"\s*:/.test(t)) return { shape: "entries", query: `${MEMBER_SCOPE}{ ${t} }` };
  return { shape: "expression", query: `${MEMBER_SCOPE}{ "value": ${t} }` };
}

/** Given params plus a dummy for every other `$name`: a number where it bounds a slice. */
function withDummyParams(query: string, given: Record<string, unknown> = {}): Record<string, unknown> {
  const params: Record<string, unknown> = { ...given };
  for (const [, name] of query.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) {
    if (name in params) continue;
    const slice = new RegExp(`\\.\\.\\.?\\s*\\$${name}\\b|\\[\\s*\\$${name}\\s*\\.\\.`);
    params[name] = slice.test(query) ? 1 : "dummy";
  }
  return params;
}

interface Case {
  label: string;
  query: string;
  params: Record<string, unknown>;
}

/** Turn a runtime value (a string or a `{ query, params }`) into the case to parse, or say why not. */
function caseOf(label: string, value: unknown): Case | string {
  if (typeof value === "string") {
    const w = wrapped(value);
    return { label: `${label} [${w.shape}]`, query: w.query, params: withDummyParams(w.query) };
  }
  if (value && typeof value === "object" && typeof (value as { query?: unknown }).query === "string") {
    const { query, params } = value as { query: string; params?: Record<string, unknown> };
    return { label: `${label} [bound]`, query, params: withDummyParams(query, params ?? {}) };
  }
  return `${label} is ${value === null ? "null" : typeof value}, not a GROQ string or { query, params }`;
}

async function casesFor(f: Found): Promise<Case[]> {
  const mod = (await import(path.join(REPO_ROOT, f.file))) as Record<string, unknown>;
  const value = mod[f.name];
  const hint = "parse it (fix BUILDER_ARGS) or list it in SKIP with a reason";
  if (f.kind === "const") {
    const c = caseOf(f.name, value);
    if (typeof c === "string") throw new Error(`${f.key}: ${c}; ${hint}`);
    return [c];
  }
  if (typeof value !== "function") throw new Error(`${f.key}: not a function at runtime`);
  const calls = BUILDER_ARGS[f.key] ?? [[]];
  return calls.map((args) => {
    const shown = args.map((a) => JSON.stringify(a)).join(", ");
    const c = caseOf(`${f.name}(${shown.length > 80 ? `${shown.slice(0, 77)}...` : shown})`, (value as (...a: unknown[]) => unknown)(...args));
    if (typeof c === "string") throw new Error(`${f.key}: ${c}; ${hint}`);
    return c;
  });
}

// ── The tests ────────────────────────────────────────────────────────────────

const FOUND = discover();
const PARSED = FOUND.filter((f) => !(f.key in SKIP));
/** What gets a parse test: never an uncovered builder, which the "covers" test reports instead. */
const RUNNABLE = PARSED.filter((f) => f.kind === "const" || f.required === 0 || f.key in BUILDER_ARGS);

describe("groq parse coverage: every exported GROQ query and builder output parses", () => {
  // WHY stubbed and not real: `sanity/env.ts` throws at import without them, and the clients
  // created at import never send a request here.
  beforeAll(() => {
    vi.stubEnv("NEXT_PUBLIC_SANITY_PROJECT_ID", "parsecheck");
    vi.stubEnv("NEXT_PUBLIC_SANITY_DATASET", "production");
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("discovers the ADR-0095 modules (a sanity floor for the heuristic)", () => {
    const files = new Set(FOUND.map((f) => f.file));
    for (const file of [
      "app/utils/serviceReadQueries.ts",
      "app/utils/memberPrivateGroq.ts",
      "app/utils/outboxSweep.ts",
      "app/utils/assignmentEmail.ts",
      "app/utils/notifyTargets.ts",
      "app/utils/kidsCommit.ts",
      "app/(client)/me/queries.ts",
      "app/mcp/reads/kidsRoster.ts",
      "app/mcp/reads/memberDirectory.ts",
      "app/utils/solverConfigWriteRequest.ts",
    ]) {
      expect(files.has(file), file).toBe(true);
    }
    expect(FOUND.map((f) => f.key)).toContain("app/utils/kidsCommit.ts#KIDS_MEMBER_AVAILABILITY_QUERY");
  });

  it("is not vacuous: a malformed priv() splice fails to parse", () => {
    // WHY: the wrapping rule must never be lenient enough to hide the bug this test is for.
    const good = '*[_type == "teamMembers"]{ "n": select(defined(*[_id == "memberPrivate." + ^._id][0]._id) => *[_id == "memberPrivate." + ^._id][0].member_name, member_name) }';
    expect(() => parse(good)).not.toThrow();
    expect(() => parse(good.replace("=>", ""))).toThrow();
    expect(() => parse(wrapped(`"a": ${"select(defined(x) => y, z)"},, "b": c`).query)).toThrow();
  });

  it("covers every discovered export: parsed, or skipped with a reason", () => {
    const uncovered = PARSED.filter((f) => f.kind === "builder" && f.required > 0 && !(f.key in BUILDER_ARGS)).map(
      (f) => `${f.key} (${f.required} required argument(s)): add it to BUILDER_ARGS or SKIP`,
    );
    expect(uncovered).toEqual([]);
  });

  it("names only discovered exports in BUILDER_ARGS, SKIP and KNOWN_BROKEN (no stale entries)", () => {
    const keys = new Set(FOUND.map((f) => f.key));
    const builders = new Set(FOUND.filter((f) => f.kind === "builder").map((f) => f.key));
    const stale = [
      ...Object.keys(BUILDER_ARGS).filter((k) => !builders.has(k)).map((k) => `BUILDER_ARGS ${k}`),
      ...Object.keys(SKIP).filter((k) => !keys.has(k)).map((k) => `SKIP ${k}`),
      ...Object.keys(KNOWN_BROKEN).filter((k) => !keys.has(k)).map((k) => `KNOWN_BROKEN ${k}`),
      ...Object.keys(BUILDER_ARGS).filter((k) => k in SKIP).map((k) => `both BUILDER_ARGS and SKIP: ${k}`),
    ];
    expect(stale).toEqual([]);
  });

  for (const f of RUNNABLE) {
    // WHY one test per export: a failure names the module and the export in the test title.
    const run = f.key in KNOWN_BROKEN ? it.fails : it;
    run(`${f.file} › ${f.name}`, async () => {
      for (const c of await casesFor(f)) {
        let error: unknown = null;
        try {
          parse(c.query, { params: c.params });
        } catch (e) {
          error = e;
        }
        expect(error, `${f.file} › ${c.label} does not parse: ${String(error)}\n--- query ---\n${c.query}`).toBeNull();
      }
    });
  }
});
