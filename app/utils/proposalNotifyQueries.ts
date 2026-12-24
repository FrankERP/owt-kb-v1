// The GROQ the proposal notification layer reads with — the debounced admin
// email (`outboxSweep`) and the "Nueva propuesta" submit email
// (`proposalNotify`).
//
// A LEAF on purpose. These were previously module-private consts inside
// `outboxSweep.ts` and an inline template literal inside `proposalNotify.ts`,
// which made them impossible to execute in a test: both modules are
// `import "server-only"` guarded and pull the Sanity clients and the env
// assertions in with them, so a test wanting one query string had to mock the
// marker AND the client module. Query strings have no runtime dependencies;
// keeping them here means a test can run them against an in-memory dataset with
// `groq-js` and catch a projection drifting, which is the failure mode that
// hand-written fixtures cannot see.
//
// Nothing here touches a client. Do not add one.
//
// `LEAD_NOTE_MESSAGES` (`./proposalMessageWrite`) is interpolated by BOTH
// queries below, so the lead-note predicate exists exactly twice in the
// codebase — that fragment and `isLeadNote` — and the two are cross-pinned by
// execution in `__tests__/leadNoteProjection.test.ts`.

import { LEAD_NOTE_MESSAGES } from "./proposalMessageWrite";
import { memberFields, priv } from "./memberPrivateGroq";
import { WORSHIP_AUDIENCE_GROQ_FILTER } from "@/app/ministries";

/**
 * The admin audience, written down ONCE for the notification layer.
 *
 * `proposalNotify` and `outboxSweep` each carried their own copy with no sync
 * guard; this is the shared definition, and `SUBMITTED_NOTIFY_QUERY` below
 * interpolates it rather than repeating the role list a third time.
 *
 * Since 2026-12-23 (Fable review; was FrankERP/owt-kb-v1#8) it leaves out a deactivated admin, an
 * admin outside Alabanza and the system accounts, the same audience as the availability email
 * (`availabilityFixCommit.ts`): a deactivated admin kept getting every «Revisar propuesta» email
 * for an app they could no longer open.
 */
export const ADMIN_RECIPIENTS_QUERY = `*[_type == "teamMembers" && ${priv("role")} in ["super-admin","admin"] && ${priv("disabled")} != true && ${WORSHIP_AUDIENCE_GROQ_FILTER} && !(string::startsWith(_id, "service-account-") || _id == "member-dev-verify")]._id`;

/**
 * The proposal the sweep classifies a `leadNotes` notice against.
 *
 * `lead_notes` is GONE from here. Nothing in the sweep reads it any more — the
 * legacy-tolerance branch included, which classifies a pre-Child-B notice
 * against the THREAD rather than against a field nothing writes. Reading it
 * would be reading a frozen value: `before` is written only by
 * `createIfNotExists` on a deterministic id, so a legacy notice keeps its shape
 * for its whole window while new code queues onto it, and comparing against the
 * frozen field would email the pre-release message and swallow every one
 * appended after.
 *
 * `status` and `service_date` must survive: the classifier needs `status` for
 * `reviewable`, and the live-date-wins rule needs `service_date`.
 *
 * `leadMessages` interpolates `LEAD_NOTE_MESSAGES` rather than restating the
 * predicate, so the filter exists exactly twice in the codebase (this fragment
 * and `isLeadNote`) and `leadNoteProjection.test.ts` cross-pins the two by
 * executing them over one fixture.
 *
 * Consumers must NOT re-filter: the array arrives pre-filtered, and a consumer
 * that filters again over a `{kind, body}` narrowing would still match — until
 * someone narrows it to `{body}`, at which point nothing matches and the
 * debounced email dies silently.
 *
 * `service_type` and the dereferenced `service` name the service in the email
 * header (`emailServiceLabel.ts`): a special's own `service_name` and `time`, so
 * two same-day sets' proposal threads read apart. Display only — a missing or
 * dangling `service_ref` yields no `service`, never a refusal.
 */
export const PROPOSAL_QUERY = `*[_type == "setlistProposal" && _id == $proposalId][0]{
  _id, status, service_date, service_type,
  "service": service_ref->{ _type, service_name, time },
  "leadMessages": ${LEAD_NOTE_MESSAGES}
}`;

/**
 * The one read behind the "Nueva propuesta" email: audience, lead name, and the
 * proposal content the email renders.
 *
 * The notes source is the THREAD. It had to move in the same delivery that
 * removed the mirror, and not a slice later: the create no longer writes
 * `lead_notes`, so sourcing the body from that field would render an EMPTY notes
 * block on every first submission carrying a note — the one flow the field
 * existed for — and a frozen pre-cutover note on every resubmit. `notesBlock`
 * renders nothing at all for an empty value (`proposalNotify.ts`), so the
 * regression is invisible rather than obvious.
 *
 * Interpolates the same `LEAD_NOTE_MESSAGES` fragment as `PROPOSAL_QUERY`, so
 * the predicate still exists exactly twice in the codebase.
 *
 * Semantic drift to accept, and it is the reason the email's own wording must
 * not say "notes attached to this submission": `lead_notes` on submit used to be
 * what the lead saved WITH that submission, whereas the newest message may be
 * days older. It is still their most recent word.
 */
export const SUBMITTED_NOTIFY_QUERY = `{
  "admins": ${ADMIN_RECIPIENTS_QUERY},
  "lead": *[_type == "teamMembers" && _id == $leadId][0]{ ${memberFields(["alias", "member_name"])} },
  "proposal": *[_type == "setlistProposal" && _id == $proposalId][0]{
    songs,
    "leadMessages": ${LEAD_NOTE_MESSAGES}
  }
}`;

export interface SubmittedNotifyRow {
  admins: string[] | null;
  lead: { alias?: string; member_name?: string } | null;
  proposal: { songs?: unknown; leadMessages?: { kind?: unknown; body?: unknown }[] | null } | null;
}
