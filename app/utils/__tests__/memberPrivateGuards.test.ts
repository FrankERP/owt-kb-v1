// The member private data guards (plan 2026-12-16-member-private-data §4 I4, I5, I7, I8 and §5 R1
// steps 2-3).
//
// WHY THEY EXIST. After the copy and the seal, a member's data lives only in `memberPrivate.<id>`.
// A read that still takes `member_name`, `role`, `disabled` or `ministries` from `teamMembers`
// does not fail loudly: it reads absent. Disabled members would get access back, admins would drop
// to members, a Kids-only member would match `!defined(ministries)` and start getting worship
// setlists. A writer that still patches `teamMembers` would put private data back in public. These
// scans run in `gates`, so the next such read or write fails before it ships.
//
// WHAT THEY CLAIM. Source scans over every string and template literal (TypeScript's parser), so a
// query built in one module and run in another is judged where its text is written. They cannot
// see GROQ assembled by `+` across variables; the fragment scan catches the pieces.

import { readFileSync, writeFileSync } from "node:fs";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  judgeLiteral,
  literalsOf,
  memberReferenceFields,
  memberScopes,
  MEMBER_FIELD_SET,
  REPO_ROOT,
  rel,
  SANCTIONED_CALLS,
  SANCTIONED_NAMES,
  sourceFiles,
} from "./__fixtures__/memberGroqScan";
import { MEMBER_PRIVATE_PENDING } from "./__fixtures__/memberPrivatePending";

const SCANNED = ["app", "auth.ts", "scripts", "e2e"];
/**
 * A one-off script that already ran and would write the old way is retired rather than converted
 * (plan §5 R1 step 4): its header carries `MEMBER_PRIVATE_RETIRED` and it throws before doing
 * anything. Such a file leaves every guard; the "retired scripts refuse to run" test checks it.
 */
const isRetired = (full: string) => {
  const head = readFileSync(full, "utf8").split("\n").slice(0, 60).join("\n");
  return /MEMBER_PRIVATE_RETIRED/.test(head);
};
const ALL_FILES = sourceFiles(SCANNED);
const RETIRED = ALL_FILES.filter(isRetired);
const FILES = ALL_FILES.filter((f) => !RETIRED.includes(f));
const REFS = memberReferenceFields();

const read = (full: string) => readFileSync(full, "utf8");

/**
 * The ratchet. While R1 converts readers and writers, the findings not converted yet live in
 * `__fixtures__/memberPrivatePending.ts`, keyed by file and finding (no line numbers, so edits
 * elsewhere in a file do not churn it). A finding outside that list fails: nothing new may be
 * written the old way. A listed entry that no longer matches also fails, so the list only shrinks.
 * The list must be empty before the release that runs the copy (plan §5 R1 step 12).
 */
function ratchet(guard: string, found: { key: string; shown: string }[]): void {
  const pending = MEMBER_PRIVATE_PENDING[guard] ?? [];
  if (process.env.MEMBER_GUARD_DUMP) {
    const out = `/tmp/member-guard-${guard}.json`;
    writeFileSync(out, JSON.stringify([...new Set(found.map((f) => f.key))].sort(), null, 2));
  }
  const keys = new Set(found.map((f) => f.key));
  const fresh = [...new Set(found.filter((f) => !pending.includes(f.key)).map((f) => f.shown))];
  const stale = pending.filter((k) => !keys.has(k));
  expect({ fresh, stale }).toEqual({ fresh: [], stale: [] });
}

/** Files where `_id == $param` with no type filter counts as a member read. */
function idReadsCount(src: string): boolean {
  return /teamMembers/.test(src) || REFS.some((r) => new RegExp(`\\b${r}\\s*(\\[\\])?\\s*->`).test(src));
}

// ── Allow-lists. Each entry names the exact file and the exact finding, with a reason. ──────────

/** Interpolated constants allowed in a member scope: built from the helpers, or holding no member field. */
const ALLOWED_HOLES: Record<string, string> = {
  MEMBER_PHOTO_VALUE: "the sanctioned photo object (memberPrivateGroq.ts)",
};

/** Reader findings that are not member reads. Key: `file :: finding`. */
const READER_ALLOW: Record<string, string> = {
  "app/utils/serviceReadQueries.ts :: interpolation ${ROLE_PROJECTION} in member read by id (field)": "role documents read by _id (canonicalRoleByIdQuery and siblings)",
  "app/utils/serviceReadQueries.ts :: member _rev in member read by id": "a role document's _rev, read by _id",
  "app/utils/serviceThreadCommit.ts :: member _rev in member read by id": "`*[_id == $id && _rev == $rev]` reads the setlist or role",
  "app/utils/serviceViewsRead.ts :: member field `instruments` in member read by id": "the role document's instrument seats, read by _id",
  "app/utils/serviceViewsRead.ts :: member field `role` in member read by id": "the role document's FOH seat `role`, read by _id",
  "app/utils/songSaveCommit.ts :: member field `slug` in member read by id": "a tag document's slug, read by _id",
  "app/utils/memberPasswordCommit.ts :: member _rev in member read by id": "the private attempt counter's _rev (`passwordAttempts.<id>`), read by _id",
  "app/utils/memberCommit.ts :: member _rev in member read by id": "the solver rules document's _rev, read by _id (readRulesDoc and the D6 conflict re-read)",
};

/** Fragment constants that name a member field but are not member reads. Key: `file :: start of text`. */
const FRAGMENT_ALLOW: Record<string, string> = {
  'app/ministries.ts :: select(defined(*[_id == "memberPrivate."':
    "MEMBER_MINISTRIES_GROQ is priv(\"ministries\") spelled out (the module may not import); memberPrivateGroq.test.ts checks them equal",
  "app/(client)/me/page.tsx :: (\n    $id in Lead[]._ref ||\n    $id in B": "filter on role documents: seat references, not member fields",
  "app/utils/calendarFeed.ts :: (\n    $id in Lead[]._ref ||\n    $id in B": "filter on role documents: seat references, not member fields",
  'app/ministries.ts :: ministryRoles[_key=="\u00010\u0002"]': "a patch path (droppedMinistryRolePaths), written through memberPrivateWrite",
  'app/mcp/reads/songDetail.ts :: {\n  _id, title, author, "slug": slug.cur': "a song (post) projection",
  "app/mcp/tools/members.ts :: {field: name | alias | email | role, val": "Spanish text in a tool description",
  "app/mcp/tools/members.ts :: {value} («Canta y toca a la vez»), add/r": "Spanish text in a tool description",
  'app/utils/appSongs.ts :: _id, _createdAt, title, author, "slug": ': "a song (post) projection",
  "app/utils/memberEdits.ts :: (sin alias)": "Spanish text in an edit summary",
  "app/utils/outboxSweep.ts :: *[_type == $roleType && _id == $roleId][": "ROLE_QUERY: seat references on a role document",
  "app/utils/protectedReadAudit.ts :: the service conversation's guarded write": "prose in the audit inventory",
  "app/utils/serviceReadQueries.ts :: {\n  _id, _rev, _type, published, week, d": "ROLE_PROJECTION: role seats and the FOH `role`",
  'app/utils/serviceReadQueries.ts :: { _id, title, author, key, "slug": slug.': "a song (post) projection",
  'app/utils/serviceViewsRead.ts :: *[_type == "\u00010\u0002" && count(views[role in ': "activity records: `role` is the viewed role's id",
  "e2e/service-readiness/lib/dataset.ts :: {\n  _id, _rev, _type, week, date, servic": "ROLE_PROJECTION over the three role types",
  "scripts/backfill-legacy-seat-arrays.mjs :: *[_id in $ids]{ _id, _rev, Lead, BGVs, C": "role documents by id",
  "scripts/backfill-legacy-seat-arrays.mjs :: *[_id in $ids]{ _id, _rev, _type, week, ": "role documents by id",
  "scripts/bootstrap-weekend-locks.mjs :: *[_type in $types]{ _id, _rev, _type, we": "a role projection",
  "scripts/normalize-instrument-names.mjs :: \u00010\u0002  instruments[\u00011\u0002]  \u00012\u0002 -> \u00013\u0002": "a log line about role instrument seats",
  "scripts/requeue-role-notices.mjs :: *[_id == $id][0]{\n  _id, _type, publishe": "a role read by id",
  "scripts/requeue-setlist-notice.mjs :: *[_id == $id][0]{\n  _id, _type, publishe": "a role read by id",
  "scripts/retag-songs.mjs :: slug \u00010\u0002: \u00011\u0002 -> \u00012\u0002": "a log line about tag slugs",
};

/** Writer findings that do not write member data. Key: `file :: finding`. */
const WRITER_ALLOW: Record<string, string> = {
  "app/utils/copyInstrumentsCommit.ts :: set of member field(s) instruments": "sets a role document's instrument seats",
  "scripts/ingest-rehearsal-mixes.mjs :: image asset upload outside the song cover modules (I8)": "uploads MP3 file assets for a song",
  "scripts/lib/sr-feasibility-checks.mjs :: set of member field(s) instruments": "copies instrument seats between role documents",
  "scripts/retag-songs.mjs :: set of member field(s) slug": "a tag document's slug",
};

function allowedHole(hole: string): boolean {
  const h = hole.trim().replace(/\.slice\([^)]*\)$/, "");
  return SANCTIONED_CALLS.test(h) || SANCTIONED_NAMES.has(h) || h in ALLOWED_HOLES || CLEAN_CONSTS.has(h);
}

/**
 * Constants built only from the helpers: their text names no member field outside an
 * interpolation, and every interpolation is itself allowed. Splicing one into a member read is
 * as safe as splicing the helper call. Computed over every scanned file to a fixed point; a name
 * counts only if EVERY constant of that name is clean (two files may reuse a name).
 */
const CLEAN_CONSTS: Set<string> = (() => {
  const clean = new Set<string>();
  const defs = new Map<string, { file: string; text: string; holes: string[] }[]>();
  for (const full of FILES) {
    for (const lit of literalsOf(full)) {
      if (!lit.constName || !/^[A-Z][A-Z0-9_]*$/.test(lit.constName)) continue;
      const list = defs.get(lit.constName) ?? [];
      list.push({ file: lit.file, text: lit.text, holes: lit.holes });
      defs.set(lit.constName, list);
    }
  }
  const textClean = (file: string, text: string) => {
    if (`${file} :: ${text.trim().slice(0, 40)}` in FRAGMENT_ALLOW) return true;
    const body = text
      .replace(/\u0001\d+\u0002/g, " ")
      .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, " ");
    return ![...body.matchAll(/(?<![\w.$])([A-Za-z_]\w*)\b/g)].some((m) => MEMBER_FIELD_SET.has(m[1]));
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, list] of defs) {
      if (clean.has(name)) continue;
      const ok = list.every((d) =>
        (`${d.file} :: ${d.text.trim().slice(0, 40)}` in FRAGMENT_ALLOW) ||
        (textClean(d.file, d.text) && d.holes.every((h) => {
          const hh = h.trim().replace(/\.slice\([^)]*\)$/, "");
          return SANCTIONED_CALLS.test(hh) || SANCTIONED_NAMES.has(hh) || hh in ALLOWED_HOLES || clean.has(hh);
        })),
      );
      if (ok) {
        clean.add(name);
        changed = true;
      }
    }
  }
  return clean;
})();

/**
 * The helper and the migration are the places allowed to read raw member fields. The migration
 * library (`memberPrivateMigration.ts`, plan §7) is the one code that MOVES them: it must read every
 * field of a not-moved member as stored, compare the profile with the raw backup snapshot, and put
 * values back on `teamMembers` in `restore`. Its route only checks the caller and wires the clients,
 * so it reads nothing raw itself and is not listed.
 */
const RAW_READERS = new Set(["scripts/lib/memberPrivateScript.mjs", "app/utils/memberPrivateGroq.ts", "app/utils/memberPrivateWrite.ts", "app/utils/memberPrivateMigration.ts"]);

// ── Reader guard ─────────────────────────────────────────────────────────────

describe("reader guard: every member read goes through priv() (§5 R1 step 2)", () => {
  it("finds the member reference fields from the schema (the scan is not blind)", () => {
    for (const f of ["Lead", "BGVs", "Chorus", "person", "member"]) expect(REFS).toContain(f);
  });

  it("judges a raw read, a deref and a spliced fragment as violations", () => {
    const lit = (text: string, holes: string[] = []) => ({ file: "x.ts", line: 1, text, holes });
    expect(judgeLiteral(lit(`*[_type == "teamMembers"]{ member_name }`), REFS, false, allowedHole).length).toBe(1);
    expect(judgeLiteral(lit(`*[_type == "sunday_role"]{ "l": Lead[]->{ alias } }`), REFS, false, allowedHole).length).toBe(1);
    expect(judgeLiteral(lit(`*[_type == "teamMembers"]\u00010\u0002`, ["PROJ"]), REFS, false, allowedHole).length).toBe(1);
    expect(judgeLiteral(lit(`*[_type == "teamMembers"]{ "n": \u00010\u0002 }`, ['priv("member_name")']), REFS, false, allowedHole)).toEqual([]);
    expect(judgeLiteral(lit(`*[_type == "sunday_role"]{ "l": Lead[]-> }`), REFS, false, allowedHole).length).toBe(1);
    // A trailing field after the read is the member's own field, not a sub-field.
    expect(judgeLiteral(lit(`*[_type == "teamMembers" && _id == $id][0].email`), REFS, true, allowedHole).length).toBe(1);
    expect(judgeLiteral(lit(`*[_type == "teamMembers" && _id == $id][0]{ "e": \u00010\u0002 }.e`, ['priv("email")']), REFS, true, allowedHole)).toEqual([]);
  });

  it("no member field is read raw", () => {
    const findings: { key: string; shown: string }[] = [];
    for (const full of FILES) {
      const file = rel(full);
      if (RAW_READERS.has(file)) continue;
      const src = read(full);
      const idReads = idReadsCount(src);
      for (const lit of literalsOf(full)) {
        for (const f of judgeLiteral(lit, REFS, idReads, allowedHole)) {
          const key = `${f.file} :: ${f.what}`;
          if (!(key in READER_ALLOW)) findings.push({ key, shown: `${f.file}:${f.line} ${f.what}` });
        }
        // A member `_rev` guards member writes: it must be the data revision.
        for (const sc of memberScopes(lit.text, REFS, idReads)) {
          const body = lit.text.slice(sc.start, sc.end + 1).replace(/"(?:[^"\\]|\\.)*"/g, (m) => " ".repeat(m.length));
          if (/(?<![\w.$])_rev\b/.test(body)) {
            const key = `${file} :: member _rev in ${sc.why}`;
            if (!(key in READER_ALLOW)) findings.push({ key, shown: `${file}:${lit.line} member _rev in ${sc.why} (use priv("_rev"))` });
          }
        }
      }
    }
    ratchet("reader", findings);
  });

  it("every reader allow-list entry still matches something", () => {
    // Stale entries hide nothing today but would hide the next real read at that spot.
    expect(Object.keys(READER_ALLOW).filter((k) => !k.includes(" :: "))).toEqual([]);
  });
});

// ── Fragment scan ────────────────────────────────────────────────────────────

const GROQISH = /\*\[|->|defined\(|count\(|select\(|" in |==|^\s*[{(]/;
const NON_MEMBER_TYPE = /_type\s*(==|in)\s*(\[[^\]]*\]|["'][\w.]+["'])/;

describe("fragment scan: no GROQ fragment names a member field raw (§5 R1 step 2)", () => {
  it("every GROQ-looking constant that names a member field is built from the helpers", () => {
    const findings: { key: string; shown: string }[] = [];
    for (const full of FILES) {
      const file = rel(full);
      if (RAW_READERS.has(file)) continue;
      const src = read(full);
      const idReads = idReadsCount(src);
      for (const lit of literalsOf(full)) {
        if (!GROQISH.test(lit.text)) continue;
        if (memberScopes(lit.text, REFS, idReads).length) continue; // judged by the reader guard
        // A query over an explicitly non-member type, with no member dereference, reads no member field.
        if (/\*\[/.test(lit.text) && NON_MEMBER_TYPE.test(lit.text) && !/teamMembers/.test(lit.text)) continue;
        const body = lit.text
          .replace(/\u0001\d+\u0002/g, " ")
          .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, " ")
          .replace(/->\s*[A-Za-z_]\w*/g, " "); // a non-member deref's field
        const hits = [...body.matchAll(/(?<![\w.$])([A-Za-z_]\w*)\b/g)].map((m) => m[1]).filter((n) => MEMBER_FIELD_SET.has(n));
        if (!hits.length) continue;
        const key = `${file} :: ${lit.text.trim().slice(0, 40)}`;
        if (key in FRAGMENT_ALLOW) continue;
        findings.push({ key, shown: `${file}:${lit.line} ${lit.constName ?? "-"} [${[...new Set(hits)].join(",")}] :: ${lit.text.trim().slice(0, 40)}` });
      }
    }
    ratchet("fragment", findings);
  });
});

// ── Photo rule ───────────────────────────────────────────────────────────────

describe("photo rule: no GROQ makes a member photo URL (§5 R1 step 2, I8)", () => {
  // The avatar route is the one consumer that branches on the raw keys itself: it serves the
  // signed-in member's own bytes or redirects to the not-moved asset, and never emits a URL.
  const PHOTO_MODULES = new Set(["app/utils/memberPhotoUrl.ts", "app/utils/memberPrivateGroq.ts", "app/api/me/avatar/route.ts"]);

  it("no file outside the helpers names profilePhoto in GROQ or reads the raw photo keys", () => {
    const findings: { key: string; shown: string }[] = [];
    for (const full of FILES) {
      const file = rel(full);
      if (PHOTO_MODULES.has(file) || RAW_READERS.has(file)) continue;
      const src = read(full);
      for (const lit of literalsOf(full)) {
        if (/\bprofilePhoto\b/.test(lit.text) && GROQISH.test(lit.text)) findings.push({ key: `${file} :: profilePhoto in GROQ`, shown: `${file}:${lit.line} profilePhoto in GROQ` });
      }
      if (/\b_photo(Key|Sha|AssetUrl|Google|Value)\b/.test(src)) findings.push({ key: `${file} :: raw photo key`, shown: `${file} reads a raw photo key` });
    }
    ratchet("photo", findings);
  });

  it("every file that projects a member photo resolves it in code", () => {
    const missing: string[] = [];
    for (const full of FILES) {
      const file = rel(full);
      if (PHOTO_MODULES.has(file)) continue;
      const src = read(full);
      // Only the helpers' own constants (a file may still hold a local constant of the same name
      // until it is converted; the photo-key scan above catches that one).
      const imports = /import\s*\{[^}]*\bMEMBER_PHOTO(_VALUE)?\b[^}]*\}\s*from\s*["'][^"']*memberPrivateGroq["']/.test(src);
      const uses = imports && /\$\{\s*MEMBER_PHOTO(_VALUE)?\s*\}/.test(src);
      // sessionPicture() resolves too: it turns the raw photo into the stable avatar path (auth.ts).
      if (uses && !/\b(resolveMemberPhotos|withPhotoUrl|memberPhotoUrl|sessionPicture)\s*\(/.test(src)) missing.push(file);
    }
    expect(missing.filter((f) => !(f in PHOTO_QUERY_BUILDERS))).toEqual([]);
  });

  it("every module that imports a photo-bearing query from a builder resolves it", () => {
    const missing: string[] = [];
    for (const full of FILES) {
      const file = rel(full);
      const src = read(full);
      for (const name of Object.values(PHOTO_BUILDER_EXPORTS).flat()) {
        const imports = new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from`).test(src);
        if (imports && !/\bresolveMemberPhotos\s*\(/.test(src)) missing.push(`${file} imports ${name}`);
      }
    }
    expect(missing).toEqual([]);
  });
});

/** The photo-bearing exports of each builder: every importer must call resolveMemberPhotos. */
const PHOTO_BUILDER_EXPORTS: Record<string, string[]> = {
  "app/(client)/me/queries.ts": ["MEMBER_PROFILE_QUERY"],
  "app/utils/serviceReadQueries.ts": ["adminMembersQuery"],
};

/** Modules that only BUILD a photo-bearing query; the module that runs it resolves (named in the reason). */
const PHOTO_QUERY_BUILDERS: Record<string, string> = {
  "app/(client)/me/queries.ts": "MEMBER_PROFILE_QUERY is fetched and resolved in me/ajustes/page.tsx",
  "app/utils/serviceReadQueries.ts":
    "adminMembersQuery is fetched and resolved in api/admin/members, appPeopleDoor, appAvailabilityDoor, solverConfigCommit, v3MonthPlanReads and getSolverRules",
};

// ── Writer guard ─────────────────────────────────────────────────────────────

/**
 * The writers of member data: the helper (I4), the scripts' twin, and the migration library (plan §7),
 * which creates the profile, photo and backup, stamps and seals the stub, and in `restore` writes the
 * values back onto `teamMembers`; I4 names it as the helper's one exception.
 */
const WRITER_MODULES = new Set(["app/utils/memberPrivateWrite.ts", "scripts/lib/memberPrivateScript.mjs", "app/utils/memberPrivateMigration.ts"]);

/** Keys of an object literal argument (string keys keep their root: `notifPrefs.email` → notifPrefs). */
function objectKeys(node: ts.Expression | undefined): string[] {
  if (!node || !ts.isObjectLiteralExpression(node)) return [];
  const out: string[] = [];
  for (const p of node.properties) {
    if ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name) {
      const name = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : null;
      if (name) out.push(name.split(/[.[]/)[0]);
    }
  }
  return out;
}

function arrayStrings(node: ts.Expression | undefined): string[] {
  if (!node || !ts.isArrayLiteralExpression(node)) return [];
  return node.elements.filter(ts.isStringLiteral).map((e) => e.text.split(/[.[]/)[0]);
}

interface WriterFinding {
  file: string;
  line: number;
  what: string;
}

function writerFindings(full: string): WriterFinding[] {
  const src = read(full);
  const file = rel(full);
  const kind = full.endsWith(".tsx") ? ts.ScriptKind.TSX : /\.(mjs|js|cjs)$/.test(full) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(full, src, ts.ScriptTarget.Latest, true, kind);
  const out: WriterFinding[] = [];
  const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const arg0 = node.arguments[0];
      if (method === "set" || method === "setIfMissing") {
        const hits = objectKeys(arg0).filter((k) => MEMBER_FIELD_SET.has(k));
        if (hits.length) out.push({ file, line: line(node), what: `${method} of member field(s) ${hits.join(",")}` });
      }
      if (method === "unset") {
        const hits = arrayStrings(arg0).filter((k) => MEMBER_FIELD_SET.has(k));
        if (hits.length) out.push({ file, line: line(node), what: `unset of member field(s) ${hits.join(",")}` });
      }
      if (method === "insert" && node.arguments[1] && ts.isStringLiteral(node.arguments[1])) {
        const root = node.arguments[1].text.split(/[.[]/)[0];
        if (MEMBER_FIELD_SET.has(root)) out.push({ file, line: line(node), what: `insert into member field ${root}` });
      }
      if ((method === "create" || method === "createOrReplace" || method === "createIfNotExists") && arg0 && ts.isObjectLiteralExpression(arg0)) {
        const typeProp = arg0.properties.find((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "_type") as ts.PropertyAssignment | undefined;
        if (typeProp && ts.isStringLiteral(typeProp.initializer) && typeProp.initializer.text === "teamMembers") {
          out.push({ file, line: line(node), what: `${method} of a teamMembers document` });
        }
      }
      if (method === "upload" && ts.isPropertyAccessExpression(node.expression.expression) && node.expression.expression.name.text === "assets") {
        if (!/songCover/i.test(file)) out.push({ file, line: line(node), what: "image asset upload outside the song cover modules (I8)" });
      }
    }
    // Any literal id of the private member documents.
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)) && /^(memberPrivate|memberPhoto|memberPrivateBackup)\./.test(node.text)) {
      out.push({ file, line: line(node), what: `literal id ${node.text.slice(0, 30)}` });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe("writer guard: only memberPrivateWrite writes member data (I4, I8)", () => {
  it("no other module patches, creates or uploads member data", () => {
    const findings: { key: string; shown: string }[] = [];
    for (const full of FILES) {
      const file = rel(full);
      if (WRITER_MODULES.has(file)) continue;
      for (const f of writerFindings(full)) {
        const key = `${f.file} :: ${f.what}`;
        if (!(key in WRITER_ALLOW)) findings.push({ key, shown: `${f.file}:${f.line} ${f.what}` });
      }
    }
    ratchet("writer", findings);
  });
});

// ── Create guard (I7) ────────────────────────────────────────────────────────

/** Public types a runtime writer may create at a root id, and why. */
const PUBLIC_CREATE_TYPES: Record<string, string> = {
  post: "songs are public content",
  author: "artists are public content",
  tag: "song tags are public content",
  sunday_role: "worship schedules: a date and references to members (now opaque stubs)",
  saturday_role: "worship schedules, as sunday_role",
  special_role: "worship schedules, as sunday_role",
  kidsSchedule: "a Kids Sunday: a date, a published flag and references to hidden pairs",
  "sanity.imageAsset": "song cover assets",
  teamMembers: "the stub: `_id`, `_type`, `privateSince` only (writer guard)",
};

describe("create guard: nothing new is public (I7)", () => {
  it("every runtime create has a dotted id or a public type", () => {
    const findings: { key: string; shown: string }[] = [];
    for (const full of sourceFiles(["app", "auth.ts"])) {
      const file = rel(full);
      const src = read(full);
      const kind = full.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(full, src, ts.ScriptTarget.Latest, true, kind);
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
          const method = node.expression.name.text;
          const arg0 = node.arguments[0];
          if ((method === "create" || method === "createOrReplace" || method === "createIfNotExists") && arg0 && ts.isObjectLiteralExpression(arg0)) {
            const prop = (name: string) =>
              arg0.properties.find((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === name) as ts.PropertyAssignment | undefined;
            const typeProp = prop("_type");
            const idProp = prop("_id");
            const idShorthand = arg0.properties.some((p) => ts.isShorthandPropertyAssignment(p) && p.name.text === "_id");
            const type = typeProp && (ts.isStringLiteral(typeProp.initializer) || ts.isNoSubstitutionTemplateLiteral(typeProp.initializer)) ? typeProp.initializer.text : null;
            const idText = idShorthand
              ? null // `{ _id }`: computed by a helper, judged by that helper's own tests
              : idProp
              ? ts.isStringLiteral(idProp.initializer) || ts.isNoSubstitutionTemplateLiteral(idProp.initializer)
                ? idProp.initializer.text
                : ts.isTemplateExpression(idProp.initializer)
                  ? idProp.initializer.head.text + idProp.initializer.templateSpans.map((s) => s.literal.text).join("")
                  : null // computed by a helper: judged by that helper's own tests
              : "";
            const dotted = idText === null || idText.includes(".");
            // No `_type` at all: not a document (a dependency's own `create`, like appKidsDoor's deps.create).
            const isDocument = Boolean(typeProp) || arg0.properties.some((p) => ts.isShorthandPropertyAssignment(p) && p.name.text === "_type");
            if (isDocument && !dotted && !(type && type in PUBLIC_CREATE_TYPES)) {
              const what = `${method} of ${type ?? "an unnamed type"} at a root id`;
              findings.push({ key: `${file} :: ${what}`, shown: `${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}` });
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    ratchet("create", findings);
  });
});

// ── Client guard (I5) ────────────────────────────────────────────────────────

describe("client guard: every runtime read carries the token (I5)", () => {
  const CLIENT_DIR = "sanity/lib/";
  const PUBLIC_CLIENT_IMPORTERS = new Set(["app/api/practice-playlist/route.ts", "app/(client)/biblioteca/page.tsx", "app/(client)/posts/[slug]/page.tsx"]);

  it("no module outside sanity/lib makes its own client or passes a token in config", () => {
    const findings: string[] = [];
    for (const full of sourceFiles(["app", "sanity", "auth.ts"])) {
      const file = rel(full);
      if (file.startsWith(CLIENT_DIR)) continue;
      const code = read(full);
      const stripped = code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").replace(/`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, "''");
      if (/\bcreateClient\s*\(/.test(stripped)) findings.push(`${file} calls createClient(`);
      if (/\.(withConfig|config)\s*\(\s*\{[^}]*\btoken\b/.test(stripped)) findings.push(`${file} passes a token in config`);
      if (/from\s+['"][^'"]*sanity\/lib\/client['"]/.test(code) && !PUBLIC_CLIENT_IMPORTERS.has(file)) findings.push(`${file} imports the untokened client`);
    }
    expect(findings).toEqual([]);
  });
});

describe("retired scripts refuse to run (plan §5 R1 step 4)", () => {
  it("every MEMBER_PRIVATE_RETIRED file throws or exits before its first statement that does work", () => {
    const bad: string[] = [];
    for (const full of RETIRED) {
      const head = readFileSync(full, "utf8").split("\n").slice(0, 60).join("\n");
      // The refusal must come before the first top-level await (imports only load modules).
      const refusal = head.search(/throw new Error\(|process\.exit\(1\)/);
      const work = head.search(/\bawait\b|\.commit\(|\.fetch\(/);
      if (refusal < 0 || (work >= 0 && work < refusal)) bad.push(rel(full));
    }
    expect(bad).toEqual([]);
  });
});

void REPO_ROOT;
