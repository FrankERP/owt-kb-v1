import { type SchemaTypeDefinition } from 'sanity';
import { post } from './schemas/post';
import { tag } from './schemas/tag';
import { author } from './schemas/author';
import { featuredSongs } from './schemas/setList';
import { saturdaySongs } from './schemas/satSongs';
import { saturdayRole } from './schemas/satRole';
import { sundayRole } from './schemas/sunRole';
import { memberPhoto, memberPrivate, memberPrivateBackup, teamMembers } from './schemas/worshipTeam';
import { specialRole } from './schemas/specialRole';
import { loginEvent } from './schemas/loginEvent';
import { setlistProposal } from './schemas/setlistProposal';
// Internal Service Readiness A2 coordination types — hidden/read-only, never
// authored by hand. See sanity/schemas/roleTargetLock.ts, roleCreationReceipt.ts,
// and notificationOutbox.ts.
import { roleTargetLock } from './schemas/roleTargetLock';
import { roleCreationReceipt } from './schemas/roleCreationReceipt';
import { notificationOutbox } from './schemas/notificationOutbox';
import { specialIdentityCoordinator } from './schemas/specialIdentityCoordinator';
// The shared planner rule set (P6). Hidden + read-only for the same reason the
// coordination types are: the Studio would be a second write path around the
// admin-gated route, with no `_rev` check and no `_key` minting. See
// sanity/schemas/solverConfig.ts.
import { solverConfig } from './schemas/solverConfig';
// The monthly eligibility record of the fairness ledger (solver v3 C2). Hidden +
// read-only and governed like `solverConfig`. See sanity/schemas/fairnessMonth.ts.
import { fairnessMonth } from './schemas/fairnessMonth';
// Oasis Kids scheduling vertical (P2): pair roster + one schedule document per
// Sunday at a deterministic id. See sanity/schemas/kidsPair.ts and
// sanity/schemas/kidsSchedule.ts.
import { kidsPair } from './schemas/kidsPair';
import { kidsSchedule } from './schemas/kidsSchedule';
// MCP OAuth-state document types (P0 auth): hidden/read-only, never authored
// by hand. See sanity/schemas/mcpOauthGrant.ts and mcpOauthCodeRedemption.ts.
import { mcpOauthGrant } from './schemas/mcpOauthGrant';
import { mcpOauthCodeRedemption } from './schemas/mcpOauthCodeRedemption';
// Native-app sign-in state (ADR-0091): same internal, read-only treatment.
import { appAuthGrant } from './schemas/appAuthGrant';
import { appAuthCodeRedemption } from './schemas/appAuthCodeRedemption';
// The member calendar feed's per-member generation counter (ADR-0057): hidden/read-only,
// written only by POST /api/me/calendar-feed. See sanity/schemas/calendarFeed.ts.
import { calendarFeed } from './schemas/calendarFeed';
// The admin assistant's per-admin monthly spend counter (ADR-0060), internal machine state
// written only by POST /api/admin/chat. See sanity/schemas/adminChatUsage.ts.
import { adminChatUsage } from './schemas/adminChatUsage';

// The MCP month proposal (P4 on solver v3): hidden/read-only, written only by
// app/mcp/monthProposals/proposalStore.ts. See sanity/schemas/mcpProposal.ts.
import { mcpProposal } from './schemas/mcpProposal';
// Internal: availability conflicts and their proposals (ADR-0079), written only by
// app/utils/availabilityFixCommit.ts. See sanity/schemas/availabilityConflict.ts.
import { availabilityConflict } from './schemas/availabilityConflict';
// Internal: Jóvenes' meetings (ADR-0081), dotted ids, read only through
// app/utils/ministryEventReads.ts. See sanity/schemas/ministryEvent.ts.
import { ministryEvent } from './schemas/ministryEvent';
// The conversation about a service before its setlist proposal exists (ADR-0065).
import { serviceThread } from './schemas/serviceThread';
// Inicio's team photo (ADR-0070): one document, edited in the Studio.
import { homeSettings } from './schemas/homeSettings';
// A native app's push device (N-P1): private, written only by `appPushDeviceCommit.ts`.
import { appPushDevice } from './schemas/appPushDevice';
// A member's password-change attempt counter (N-PF1 D4): private, written only by `memberPasswordCommit.ts`.
import { passwordAttempts } from './schemas/passwordAttempts';
import { rehearsalMixAudio } from './schemas/rehearsalMixAudio';
// A member's activity (MA1): private, written only by `memberActivityCommit.ts`.
import { memberActivity } from './schemas/memberActivity';
// A member's avisos and their read state (N-N1): private, written only by `memberNoticeCommit.ts`.
import { memberNotice } from './schemas/memberNotice';
import { memberNoticeState } from './schemas/memberNoticeState';
import { serverError } from './schemas/serverError';
import { signInAttempts } from './schemas/signInAttempts';

export const schema: { types: SchemaTypeDefinition[] } = {
  types: [post, tag, author, featuredSongs, saturdaySongs, saturdayRole, sundayRole, teamMembers, specialRole, loginEvent, setlistProposal, roleTargetLock, roleCreationReceipt, notificationOutbox, specialIdentityCoordinator, solverConfig, fairnessMonth, kidsPair, kidsSchedule, mcpOauthGrant, mcpOauthCodeRedemption, appAuthGrant, appAuthCodeRedemption, appPushDevice, passwordAttempts, memberNotice, memberNoticeState, calendarFeed, adminChatUsage, mcpProposal, serviceThread, availabilityConflict, ministryEvent, memberActivity, homeSettings, memberPrivate, memberPhoto, memberPrivateBackup, rehearsalMixAudio, serverError, signInAttempts],
}
