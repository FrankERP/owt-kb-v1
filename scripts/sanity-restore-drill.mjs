// The restore drill: prove a nightly backup can really be restored (ADR-0098, docs/BACKUPS.md).
//
//   node scripts/sanity-restore-drill.mjs <copy.ndjson.gz> --apply
//
// Restores the copy with Sanity's own importer into a NEW, temporary dataset of the VERIFICATION
// project, exports it again, compares every document with the copy, and deletes the dataset. It can
// never touch production: the project id below is fixed and is another project, and the only dataset it
// deletes is the one it created, by the name it generated.
//
// The temporary dataset is public, as every dataset of a Free project is, so while it lives it shows
// what production already shows: songs, services and ids. Members stay in dotted (hidden) documents.
//
// Runs where `npx sanity login` was done (Frank's Mac): it uses that session, no token. Prints counts,
// and ids only for documents that did not match.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { compareDocuments, readDocuments } from "./lib/backup-compare.mjs";
import { VERIFICATION_PROJECT_ID } from "./lib/sr-verification.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { apply: { type: "boolean", default: false }, keep: { type: "boolean", default: false } } });
const file = positionals[0];
if (!file) {
  console.error("Usage: node scripts/sanity-restore-drill.mjs <copy.ndjson.gz> [--apply] [--keep]");
  process.exit(1);
}

const backup = readDocuments(readFileSync(file));
const dataset = `restore-drill-${Date.now().toString(36)}`;
console.log(`Copy: ${backup.size} documents.`);
console.log(`Plan: project ${VERIFICATION_PROJECT_ID}, temporary dataset ${dataset}: create, import, export, compare, delete.`);
if (!values.apply) {
  console.log("Dry run. Add --apply to do it.");
  process.exit(0);
}

const sanity = (args) => {
  const r = spawnSync("npx", ["sanity", "datasets", ...args, "--project-id", VERIFICATION_PROJECT_ID], { stdio: "inherit" });
  if (r.status !== 0) throw new Error(`sanity datasets ${args[0]} failed`);
};

const dir = mkdtempSync(join(tmpdir(), "restore-drill-"));
let created = false;
let good = false;
// Ctrl-C stops the `sanity` command that is running; this keeps the script alive to clean up below.
process.on("SIGINT", () => {});
try {
  // Before the call: one that times out may still have created it, and the name is only ours.
  created = true;
  sanity(["create", dataset, "--visibility", "public"]);
  // The asset documents point at production's files. That is what a real restore wants too, and
  // checking each of ~5,000 addresses first would only slow the drill.
  sanity(["import", file, "--dataset", dataset, "--allow-assets-in-different-dataset", "--allow-failing-assets"]);
  const archive = join(dir, "restored.tar.gz");
  sanity(["export", dataset, archive, "--raw"]);
  if (spawnSync("tar", ["-xzf", archive, "-C", dir], { stdio: "inherit" }).status !== 0) throw new Error("could not open the export");
  const data = readdirSync(dir, { recursive: true }).map(String).find((f) => f.endsWith("data.ndjson"));
  if (!data) throw new Error("the export has no data.ndjson");
  const result = compareDocuments(backup, readDocuments(readFileSync(join(dir, data))));
  console.log(`Same: ${result.same}. Missing: ${result.missing.length}. Different: ${result.different.length}. Extra: ${result.extra.length}.`);
  for (const k of ["missing", "different", "extra"]) if (result[k].length) console.log(`${k}: ${result[k].slice(0, 20).join(", ")}`);
  good = result.same === backup.size && result.extra.length === 0;
  console.log(good ? "RESTORE OK: every document came back the same." : "RESTORE NOT OK.");
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
} finally {
  rmSync(dir, { recursive: true, force: true });
  if (created && !values.keep) {
    try {
      sanity(["delete", dataset, "--force"]);
    } catch {
      console.error(`Delete it by hand: npx sanity datasets delete ${dataset} --project-id ${VERIFICATION_PROJECT_ID}`);
      good = false;
    }
  }
}
process.exit(good ? 0 : 1);
