// The approval's pushes, folded (N-P1 spec 2026-12-09 D9 + D11.2, amendment A12).
//
// An approval writes the live setlist (READY or CHANGED, D9) and may adopt a
// «Mensaje del pastor» and a «Mensaje para el equipo» where none was (D11.2). One
// approval never sends one person three pushes: whoever gets the READY push gets
// ONE «Setlist de la semana» whose body adds «Hay un mensaje del pastor.» / «Hay un
// mensaje para el equipo.»; whoever is only in a message's audience gets that
// message push alone. Songs that CHANGED are said at the flush, with what changed
// (ADR-0106), so there the message pushes go standalone: a message appearing over a
// setlist that already had songs is a reopened proposal, rare.
//
// ONE `after()` block, registered by the approval AFTER the adoption answered. The
// authors — the proposal's lead and contributors and the approving admin — are left
// out of the message pushes (never the setlist push: no exclusions there, D9.3).
//
// N-N1 D2: the members whose setlist push is off (the descriptor's `muted`) get one
// SILENT `setlist` group with the base payload: the aviso is kept, the phone does
// not buzz. Their message pushes are unchanged (never folded into the silent one).

import { after } from "next/server";

import { sendPush, type NotifCategory, type PushPayload } from "./push";
import {
  attempt,
  attemptSync,
  pushBlockBound,
  runPushBlock,
  setlistPushPayload,
  type SetlistPushDescriptor,
} from "./serviceMutationSideEffects";
import {
  teamMessagePayload,
  teamMessagePushAllowed,
  teamMessageRecipients,
  type TeamMessageKind,
} from "./serviceThreadNotify";

export interface ApprovalPushInput {
  roleId: string;
  serviceDate: string;
  published: unknown;
  /** The canonical service role (its seats name the message audiences). */
  role: unknown;
  /** The setlist push the approval is due (`planSetlistPush`), or null. */
  setlistPush: SetlistPushDescriptor | null;
  /** A pastor's message was adopted where none was (`adoptProposalPastorMessage` → `copied`). */
  pastorAppeared: boolean;
  /** The approval wrote a team note where the stored one was empty. */
  teamNoteAppeared: boolean;
  /** Left out of the message pushes. */
  authorIds: (string | null)[];
  committedAt: number;
}

export interface ApprovalPushGroup {
  recipients: string[];
  category: NotifCategory;
  payload: PushPayload;
  /** N-N1 D2: kept as an aviso only (`sendPush(…, { silent: true })`). Present only when true. */
  silent?: true;
}

/** The folded pushes, one per person, grouped by identical message. Pure. */
export function approvalPushGroups(input: {
  roleId: string;
  serviceDate: string;
  setlist: SetlistPushDescriptor | null;
  pastorRecipients: string[];
  teamRecipients: string[];
  /** N-N1 D2: the setlist's muted members (its descriptor's `muted`); used only with `setlist`. */
  mutedSetlist?: string[];
}): ApprovalPushGroup[] {
  const groups = new Map<string, ApprovalPushGroup>();
  const add = (memberId: string, category: NotifCategory, payload: PushPayload) => {
    const key = `${category}|${payload.title}|${payload.body}|${payload.path}`;
    const group = groups.get(key) ?? { recipients: [], category, payload };
    group.recipients.push(memberId);
    groups.set(key, group);
  };
  const pastor = new Set(input.pastorRecipients);
  const team = new Set(input.teamRecipients);
  const setlist = new Set(input.setlist?.recipients ?? []);
  const everyone = new Set([...setlist, ...pastor, ...team]);
  for (const memberId of everyone) {
    const kinds: TeamMessageKind[] = [];
    if (pastor.has(memberId)) kinds.push("pastor");
    if (team.has(memberId)) kinds.push("team");
    if (input.setlist && setlist.has(memberId)) {
      const base = setlistPushPayload(input.roleId, input.serviceDate);
      const extra = [
        ...(kinds.includes("pastor") ? ["Hay un mensaje del pastor."] : []),
        ...(kinds.includes("team") ? ["Hay un mensaje para el equipo."] : []),
      ];
      add(memberId, "setlist", extra.length ? { ...base, body: `${base.body} ${extra.join(" ")}` } : base);
    } else if (kinds.length) {
      add(memberId, "assignments", teamMessagePayload(kinds, input.roleId, input.serviceDate));
    }
  }
  const out = [...groups.values()];
  if (input.setlist) {
    const muted = [...new Set(input.mutedSetlist ?? [])].filter((id) => !setlist.has(id));
    if (muted.length) {
      out.push({
        recipients: muted,
        category: "setlist",
        payload: setlistPushPayload(input.roleId, input.serviceDate),
        silent: true,
      });
    }
  }
  return out;
}

/**
 * Register the approval's ONE push block. Returns the message recipients it
 * registered for (for the effects). Never throws.
 */
export function registerApprovalPushes(input: ApprovalPushInput): { pastorRecipients: string[]; teamRecipients: string[] } {
  let pastorRecipients: string[] = [];
  let teamRecipients: string[] = [];
  attemptSync("approval push register", () => {
    const messagesAllowed = teamMessagePushAllowed(input.published, input.serviceDate);
    pastorRecipients =
      messagesAllowed && input.pastorAppeared ? teamMessageRecipients(input.role, "pastor", input.authorIds) : [];
    teamRecipients =
      messagesAllowed && input.teamNoteAppeared ? teamMessageRecipients(input.role, "team", input.authorIds) : [];
    // Songs that CHANGED push at the flush (ADR-0106); only songs that appeared are folded here.
    const ready = input.setlistPush?.kind === "ready" ? input.setlistPush : null;
    const muted = ready?.muted ?? [];
    // N-N1 D2: a setlist whose whole push audience is muted still keeps its aviso, so it counts here.
    const setlist = ready && (ready.recipients.length || muted.length) ? ready : null;
    if (!setlist && !pastorRecipients.length && !teamRecipients.length) return;
    const pastor = [...pastorRecipients];
    const team = [...teamRecipients];
    after(() =>
      attempt("approval push", async () => {
        const groups = approvalPushGroups({
          roleId: input.roleId,
          serviceDate: input.serviceDate,
          setlist,
          pastorRecipients: pastor,
          teamRecipients: team,
          ...(muted.length ? { mutedSetlist: [...muted] } : {}),
        });
        await runPushBlock(
          "approval push",
          pushBlockBound(input.committedAt),
          groups.map((g) =>
            g.silent
              ? () => sendPush(g.recipients, g.category, g.payload, { silent: true })
              : () => sendPush(g.recipients, g.category, g.payload),
          ),
        );
      }),
    );
  });
  return { pastorRecipients: [...pastorRecipients], teamRecipients: [...teamRecipients] };
}
