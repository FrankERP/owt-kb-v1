// The seat-clash guard (ADR-0078) must run in every writer that changes seats,
// and before anything in it can write. A guard placed after the legacy-lock
// bootstrap would leave that bootstrap committed on a refused edit; one placed
// after the transaction would be no guard. Source order is what this pins, so a
// refactor that moves a write above the guard fails here, not in production.
//
// A NEW `*Commit.ts` fails until it is classified below: either it writes seats
// (and joins SEAT_WRITERS, guard included) or it does not.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const UTILS = path.join(process.cwd(), "app/utils");

const SEAT_WRITERS: Record<string, string> = {
  "roleEditCommit.ts": "editRole",
  "roleCreateCommit.ts": "createRole",
  "roleSwapCommit.ts": "swapRoles",
  "copyInstrumentsCommit.ts": "copyInstruments",
};

/** Writers that leave seats alone (remove a whole role, publish, songs, records, threads, Kids). */
const NON_SEAT_WRITERS = [
  "appPushDeviceCommit.ts", // N-P1: private appPushDevice documents, never a role document
  "memberNoticeCommit.ts", // N-N1: private memberNotice / memberNoticeState documents, never a role document
  "availabilityFixCommit.ts", // writes seats only through editRole («Aplicar», ADR-0079)
  "fairnessMonthCommit.ts",
  "kidsCommit.ts",
  "proposalSaveCommit.ts", // a setlistProposal and a lock heartbeat, never a seat
  "proposalMessageCommit.ts", // one message appended to a setlistProposal thread, never a seat
  "memberAvailabilityCommit.ts", // the member's own days on their teamMembers doc, never a role document
  "memberCommit.ts", // people: never a role document
  "memberActivityCommit.ts", // MA1: private memberActivity records, never a role document
  "memberPasswordCommit.ts", // N-PF1: the member's own passwordHash and attempt counter, never a role document
  "memberPhotoCommit.ts", // N-PF1: the member's own profilePhoto, never a role document
  "notifPrefsCommit.ts", // N-PF1: the member's own notifPrefs, never a role document
  "themePrefCommit.ts", // N-PF1: the member's own themePref, never a role document
  "calendarFeedCommit.ts", // N-PF1: the member's calendarFeed counter, never a role document
  "loginEventCommit.ts", // AD1: deletes a deleted member's loginEvent audit, never a role document
  "memberSelfDeleteCommit.ts", // AD1: a member's own account deletion; never a role document
  "ministryEventCommit.ts", // Jóvenes events: its own seats, never a worship role (ADR-0081)
  "proposalReviewCommit.ts",
  "publishReadyCommit.ts",
  "roleDeleteCommit.ts",
  "roleUnpublishCommit.ts",
  "serviceThreadCommit.ts",
  "setlistSaveCommit.ts",
  "solverConfigCommit.ts", // the solver rules: never a role document (ADR-0084)
  "songCoverCommit.ts", // a song's album cover: never a role document
  "songSaveCommit.ts",
];

/** Every call that writes, or that runs ahead of the writes and must not run on a refused write. */
const WRITE_STAGE_CALLS = [
  "resolveOwnedCoordination(",
  "bootstrapLegacyLock(",
  "loadSpecialIdentityCoordinator(",
  "loadTargetOccupancy(",
  ".transaction(",
];

/** Source with comments and import lines removed: several of these files name the calls in prose. */
function code(file: string): string {
  return readFileSync(path.join(UTILS, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
    .replace(/^import[\s\S]*?;$/gm, "");
}

/** The exported writer's body: from its signature to the first top-level closing brace. */
function body(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}(`);
  expect(start, `${name} is exported`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("\n}\n", start);
  return source.slice(start, end === -1 ? undefined : end);
}

describe("seat-clash guard coverage", () => {
  it("classifies every *Commit.ts as a seat writer or not", () => {
    const commits = readdirSync(UTILS).filter((f) => f.endsWith("Commit.ts")).sort();
    expect(commits).toEqual([...Object.keys(SEAT_WRITERS), ...NON_SEAT_WRITERS].sort());
  });

  it.each(Object.entries(SEAT_WRITERS))("%s judges added clashes before any write stage", (file, name) => {
    const fn = body(code(file), name);
    const guard = fn.indexOf("addedSeatClashes(");
    expect(guard, `${name} calls addedSeatClashes`).toBeGreaterThan(0);
    for (const call of WRITE_STAGE_CALLS) {
      const at = fn.indexOf(call);
      if (at === -1) continue;
      expect(at, `${name}: ${call} must come after addedSeatClashes(`).toBeGreaterThan(guard);
    }
  });

  it("keeps the guard out of the writers that change no seats", () => {
    for (const file of NON_SEAT_WRITERS) expect(code(file)).not.toContain("addedSeatClashes(");
  });
});
