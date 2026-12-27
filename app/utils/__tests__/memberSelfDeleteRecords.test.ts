// AD1 D7 + P7 (spec 2026-12-15-account-deletion-design.md): what an account deletion does to every
// kind of record that can name the person. The types are read from the registered Sanity schema
// (`sanity/schema.ts`), walked field by field, so a new type that references `teamMembers` or carries
// a member id field fails here until someone decides what a deletion does to it. Every other
// registered type must be listed as NO_MEMBER_DATA, so a new type of any kind fails until classified.

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { schema } from "@/sanity/schema";

/**
 * Field names that hold a member id or a list of them (E14 and the reviewer's list, plus P7's
 * `announcedRecipients`). A field named after a person that this list misses is this test's own
 * gap, which is why the list lives here, beside the classification.
 */
const MEMBER_ID_FIELD_NAMES = new Set([
  "member",
  "memberId",
  "sub",
  "recipients",
  "knownRecipients",
  "servedRecipients",
  "announcedRecipients",
  "actors",
  "principal",
  "appliedBy",
  "approvedBy",
  "createdBy",
  "from",
  "to",
  "by",
  "recordedBy",
  "updatedBy",
]);

type Owner = { fn: string; module: string };

type Kind =
  /** Shared records of what happened; the id stays and shows «Exmiembro». */
  | { kind: "SHARED_HISTORY" }
  /** The person's name is overwritten in place (C.1 `scrubFairnessName`); the record stays. */
  | { kind: "SCRUBBED"; owner: Owner }
  /** Live configuration: cleaned (`solverConfig`, B.1) or refused (`kidsPair`, D4). */
  | { kind: "LIVE_CONFIG" }
  /** Ids and times only, nothing personal; kept and harmless once the account is dead. */
  | { kind: "IDS_ONLY_KEPT" }
  /** The person's own record, erased by its owner module's function. */
  | { kind: "PERSONAL"; owner: Owner }
  /** The profile, rewritten into the «Exmiembro» placeholder by step B and kept. */
  | { kind: "PLACEHOLDER" }
  /** The public stub: `_id` and `privateSince` only, kept (past services reference it). */
  | { kind: "STUB" }
  /** Holds no member data at all. */
  | { kind: "NO_MEMBER_DATA" };

const SHARED: Kind = { kind: "SHARED_HISTORY" };
const NONE: Kind = { kind: "NO_MEMBER_DATA" };
const personal = (fn: string, module: string): Kind => ({ kind: "PERSONAL", owner: { fn, module } });

const CLASSIFICATION: Record<string, Kind> = {
  // Role documents and the other shared records (D7).
  sunday_role: SHARED,
  saturday_role: SHARED,
  special_role: SHARED,
  setlistProposal: SHARED,
  serviceThread: SHARED,
  ministryEvent: SHARED,
  memberNotice: SHARED,
  // An admin's chat proposal: its lines can name the person and it expires on its own.
  mcpProposal: SHARED,

  fairnessMonth: { kind: "SCRUBBED", owner: { fn: "scrubFairnessName", module: "app/utils/fairnessMonthWriteRequest.ts" } },

  kidsPair: { kind: "LIVE_CONFIG" },
  solverConfig: { kind: "LIVE_CONFIG" },

  // An admin record of ids that shows «Exmiembro».
  availabilityConflict: { kind: "IDS_ONLY_KEPT" },
  // A queued message: its delivery reads the member's email and devices, gone after steps B and C.
  notificationOutbox: { kind: "IDS_ONLY_KEPT" },
  // Sign-in grants and code receipts (P7): an id and times; `disabled` already refuses the grants.
  appAuthGrant: { kind: "IDS_ONLY_KEPT" },
  mcpOauthGrant: { kind: "IDS_ONLY_KEPT" },
  appAuthCodeRedemption: { kind: "IDS_ONLY_KEPT" },
  mcpOauthCodeRedemption: { kind: "IDS_ONLY_KEPT" },

  memberPhoto: personal("addAccountDeletion", "app/utils/memberPrivateWrite.ts"),
  memberPrivateBackup: personal("deleteMemberBackups", "app/utils/memberPrivateWrite.ts"),
  memberActivity: personal("deleteMemberActivity", "app/utils/memberActivityCommit.ts"),
  adminChatUsage: personal("deleteMemberChatUsage", "app/utils/adminChatServer.ts"),
  loginEvent: personal("deleteMemberLoginEvents", "app/utils/loginEventCommit.ts"),
  calendarFeed: personal("deleteOwnFeed", "app/utils/calendarFeedCommit.ts"),
  passwordAttempts: personal("deletePasswordAttempts", "app/utils/memberPasswordCommit.ts"),
  // A song's mix audio references (ADR-0097): a weak reference to the post, no member.
  rehearsalMixAudio: NONE,
  // A production error (ADR-0099): `redact` takes emails and ids out before it is stored.
  serverError: NONE,
  // The sign-in counters (ADR-0108): a bucket number and counts, no member, email or address.
  signInAttempts: NONE,
  appPushDevice: personal("forgetMemberDevices", "app/utils/appPushDeviceCommit.ts"),
  memberNoticeState: personal("deleteMemberNoticeState", "app/utils/memberNoticeCommit.ts"),

  memberPrivate: { kind: "PLACEHOLDER" },
  teamMembers: { kind: "STUB" },

  // No member id anywhere (checked by the scan below).
  post: NONE,
  tag: NONE,
  author: NONE,
  featuredSongs: NONE,
  saturdarSongs: NONE,
  roleTargetLock: NONE,
  roleCreationReceipt: NONE,
  specialIdentityCoordinator: NONE,
  kidsSchedule: NONE,
  homeSettings: NONE,
};

interface SchemaNode {
  name?: string;
  type?: string;
  fields?: SchemaNode[];
  of?: SchemaNode[];
  to?: SchemaNode | SchemaNode[];
}

/** The paths in a type that can name a member: a reference to `teamMembers` or a member id field name. */
function memberPaths(type: SchemaNode): string[] {
  const hits: string[] = [];
  const walk = (node: SchemaNode, at: string) => {
    if (!node || typeof node !== "object") return;
    const targets = node.to ? (Array.isArray(node.to) ? node.to : [node.to]) : [];
    if (node.type === "reference" && targets.some((t) => t.type === "teamMembers")) hits.push(`${at} -> teamMembers`);
    else if (node.name && MEMBER_ID_FIELD_NAMES.has(node.name)) hits.push(at);
    for (const f of node.fields ?? []) walk(f, `${at}.${f.name}`);
    for (const m of node.of ?? []) walk(m, `${at}[]`);
  };
  for (const f of type.fields ?? []) walk(f, f.name ?? "?");
  return hits;
}

const TYPES = schema.types as unknown as SchemaNode[];
const TYPE_NAMES = TYPES.map((t) => t.name ?? "?");

describe("account deletion — every record that can name a member is classified", () => {
  it("the scan finds the known member-bearing types (the walker itself works)", () => {
    const named = new Set(TYPES.filter((t) => memberPaths(t).length > 0).map((t) => t.name));
    for (const t of ["sunday_role", "setlistProposal", "fairnessMonth", "kidsPair", "loginEvent", "memberPrivate", "notificationOutbox"]) {
      expect(named.has(t), t).toBe(true);
    }
  });

  it("every registered schema type is classified (a new type fails until someone decides)", () => {
    const missing = TYPE_NAMES.filter((n) => !(n in CLASSIFICATION));
    expect(missing).toEqual([]);
  });

  it("the classification names only registered types", () => {
    const stale = Object.keys(CLASSIFICATION).filter((n) => !TYPE_NAMES.includes(n));
    expect(stale).toEqual([]);
  });

  it("no type that references teamMembers or carries a member id field is marked NO_MEMBER_DATA", () => {
    const wrong = TYPES.filter((t) => CLASSIFICATION[t.name ?? ""]?.kind === "NO_MEMBER_DATA")
      .map((t) => ({ type: t.name, paths: memberPaths(t) }))
      .filter((r) => r.paths.length > 0);
    expect(wrong).toEqual([]);
  });

  it("the spec's fixed decisions hold", () => {
    const kindOf = (t: string) => CLASSIFICATION[t]?.kind;
    expect(kindOf("fairnessMonth")).toBe("SCRUBBED");
    expect(kindOf("kidsPair")).toBe("LIVE_CONFIG");
    expect(kindOf("solverConfig")).toBe("LIVE_CONFIG");
    for (const t of ["availabilityConflict", "notificationOutbox", "appAuthGrant", "mcpOauthGrant", "appAuthCodeRedemption", "mcpOauthCodeRedemption"]) {
      expect(kindOf(t), t).toBe("IDS_ONLY_KEPT");
    }
    expect(kindOf("memberPrivate")).toBe("PLACEHOLDER");
    expect(kindOf("teamMembers")).toBe("STUB");
  });

  // The owner of each erased record is the module that already owns its writes (D3, E8): the function
  // must exist there, so a renamed or missing owner fails here and not silently in production.
  const owned = Object.entries(CLASSIFICATION).flatMap(([type, k]) =>
    k.kind === "PERSONAL" || k.kind === "SCRUBBED" ? [{ type, ...k.owner }] : [],
  );
  it.each(owned)("$type is erased by $fn, exported from $module", ({ fn, module }) => {
    const source = readFileSync(path.resolve(__dirname, "../../..", module), "utf8");
    expect(source).toMatch(new RegExp(`export (async )?function ${fn}\\b|export const ${fn}\\b`));
  });
});
