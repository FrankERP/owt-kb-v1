// The people reads of the chat (admin parity phase 4, slice M, D10): every published person with what
// `/super-admin` → Personas shows, read through `memberView` (the guards' own reading: absent
// `ministries` ⇒ worship, a Jóvenes level only while in Jóvenes). `list_members` never carries an
// email; `get_member` does (D10). On `operationalClient`, as every MCP Sanity read
// (`mcpSanityClients.test.ts`); a failed read throws, so the tool answers a failure, never "nobody".

import "server-only";

import { operationalClient } from "@/sanity/lib/operationalClient";
import { STORED_MEMBER_PROJECTION, memberView, type MemberView, type StoredMember } from "@/app/utils/memberEdits";
import { priv } from "@/app/utils/memberPrivateGroq";
import { isAccountDeleted } from "@/app/utils/accountDeleted";

export interface RosterMember {
  id: string;
  view: MemberView;
  /**
   * The DATA revision the read saw (`loadPerson` only). No tool sends it out; the migration's
   * `writecheck` (plan 2026-12-16-member-private-data §7) checks it equals the profile's `_rev`.
   */
  rev?: string;
  /** AD1: a deleted account's «Exmiembro» placeholder (`accountDeletedAt`). `list_members` leaves it out (D4). */
  deleted?: boolean;
}

// Ordered through priv() (ADR-0095), like the projection.
const ROSTER_QUERY = `*[_type == "teamMembers"] | order(lower(coalesce(${priv("alias")}, ${priv("member_name")})) asc)${STORED_MEMBER_PROJECTION}`;

export async function loadPeople(): Promise<RosterMember[]> {
  const rows: unknown = await operationalClient.fetch(ROSTER_QUERY, {});
  if (!Array.isArray(rows)) throw new Error("people read failed");
  return (rows as StoredMember[]).map((r) => ({ id: r._id, view: memberView(r), ...(isAccountDeleted(r) ? { deleted: true } : {}) }));
}

export async function loadPerson(id: string): Promise<RosterMember | null> {
  const row = await operationalClient.fetch<StoredMember | null>(`*[_type == "teamMembers" && _id == $id][0]${STORED_MEMBER_PROJECTION}`, { id });
  return row && typeof row._id === "string" ? { id: row._id, view: memberView(row), rev: typeof row._rev === "string" ? row._rev : undefined } : null;
}

/** How many of these ids exist as published people (D7's retry check). */
export async function countExistingPeople(ids: readonly string[]): Promise<number> {
  const n = await operationalClient.fetch<number>(`count(*[_id in $ids])`, { ids: [...ids] });
  if (typeof n !== "number") throw new Error("people id read failed");
  return n;
}
