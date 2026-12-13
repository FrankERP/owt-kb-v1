// scripts/cleanup-member-notices.mjs
// The rollback of «Avisos» (N-N1, spec docs/superpowers/specs/2026-12-11-member-notices-design.md,
// Rollout): delete every `memberNotice.*` and `memberNoticeState.*` document, every origin. The ONLY
// writer of those two types besides `app/utils/memberNoticeCommit.ts` (`memberNoticeWriters.test.ts`
// names this file as its one exception).
//
// Dry run by default: it counts what it would delete and writes nothing. `--apply` deletes, in
// transactions of 100. It needs SANITY_WRITE_TOKEN: the ids are dotted (private), so an untokened read
// answers «nothing» and would report a clean dataset that is not clean. Run it only with the owner's yes,
// after the code that records avisos is reverted (otherwise new ones keep landing).
import { createClient } from "@sanity/client";

const token = process.env.SANITY_WRITE_TOKEN ?? "";
if (!token) {
  console.error("SANITY_WRITE_TOKEN is required (the documents are private; an untokened read sees none).");
  process.exit(1);
}

const client = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || "ebb8vcnk",
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || "production",
  apiVersion: "2024-01-01",
  token,
  useCdn: false,
});

const apply = process.argv.includes("--apply");
const BATCH = 100;

const ids = await client.fetch(
  `*[(_type == "memberNotice" && string::startsWith(_id, "memberNotice.")) || (_type == "memberNoticeState" && string::startsWith(_id, "memberNoticeState."))]._id`,
);
const notices = ids.filter((id) => id.startsWith("memberNotice."));
const states = ids.filter((id) => id.startsWith("memberNoticeState."));

console.log(`Avisos (memberNotice): ${notices.length}`);
console.log(`Read states (memberNoticeState): ${states.length}`);

if (!apply) {
  console.log("\nDry run. Re-run with --apply to delete the documents counted above.");
  process.exit(0);
}

if (ids.length === 0) {
  console.log("\nNothing to delete.");
  process.exit(0);
}

let deleted = 0;
for (let i = 0; i < ids.length; i += BATCH) {
  let tx = client.transaction();
  for (const id of ids.slice(i, i + BATCH)) tx = tx.delete(id);
  await tx.commit();
  deleted += Math.min(BATCH, ids.length - i);
  console.log(`Deleted ${deleted}/${ids.length}`);
}
console.log("\nDone.");
