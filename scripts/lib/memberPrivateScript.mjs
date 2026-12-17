// The scripts' writer of member data (ADR-0095, plan 2026-12-16-member-private-data §5 R1 step 4).
//
// WHY a copy of memberPrivateWrite's rule and not an import: that module imports "server-only" and the
// app's server client, which throw outside Next's server bundle. The rule is small and the same: a
// member's data lives on `memberPrivate.<id>` once moved, on `teamMembers.<id>` before; a new member is
// created as a stub plus a profile in one transaction. The writer guard lists this file as a writer.

import { MEMBER_FIELDS, STUB_FIELD, memberPrivateId } from "../../app/utils/memberPrivateGroq.ts";

const FIELDS = new Set(MEMBER_FIELDS);

function assertFields(fields) {
  for (const path of Object.keys(fields)) {
    const root = path.split(/[.[]/)[0];
    if (!FIELDS.has(root) || root === "profilePhoto") throw new Error(`memberPrivateScript: ${path} is not a writable member field`);
  }
}

/** `{ docId, moved, rev }` for an existing member, or null when there is no `teamMembers` document. */
export async function locateMemberForScript(client, memberId) {
  const rows = await client.fetch(`*[_id in $ids]{ _id, _type, _rev }`, { ids: [memberId, memberPrivateId(memberId)] });
  const member = rows.find((r) => r._id === memberId && r._type === "teamMembers");
  if (!member) return null;
  const profile = rows.find((r) => r._id === memberPrivateId(memberId) && r._type === "memberPrivate");
  return profile ? { docId: profile._id, moved: true, rev: profile._rev } : { docId: memberId, moved: false, rev: member._rev };
}

/** Set member fields on whichever document holds the data, pinned to its revision. Returns the location written. */
export async function setMemberFieldsForScript(client, memberId, fields) {
  assertFields(fields);
  const loc = await locateMemberForScript(client, memberId);
  if (!loc) throw new Error(`memberPrivateScript: no member ${memberId}`);
  await client.patch(loc.docId).ifRevisionId(loc.rev).set(fields).commit();
  return loc;
}

/** Create a member as a stub plus a hidden profile, in one transaction (I6). */
export async function createMemberForScript(client, memberId, fields, now = new Date().toISOString()) {
  assertFields(fields);
  return client
    .transaction()
    .create({ _id: memberId, _type: "teamMembers", [STUB_FIELD]: now })
    .create({ _id: memberPrivateId(memberId), _type: "memberPrivate", memberId, ...fields })
    .commit();
}
