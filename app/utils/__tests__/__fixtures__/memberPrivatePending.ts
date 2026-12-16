// The member reads and writes that R1 has not converted yet (the ratchet in memberPrivateGuards.test.ts).
// Generated once from the guards on 2026-12-16; every conversion removes its lines, and the guard
// fails on a line that no longer matches. Must be empty before the release that runs the copy.
// Regenerate only to shrink: MEMBER_GUARD_DUMP=1 npx vitest run app/utils/__tests__/memberPrivateGuards.test.ts

export const MEMBER_PRIVATE_PENDING: Record<string, string[]> = {
  reader: [
    "app/utils/kidsCommit.ts :: member _rev in member read",
    "app/utils/kidsCommit.ts :: member field `ministries` in member read",
    "app/utils/kidsCommit.ts :: member field `unavailabilityNotes` in member read",
    "app/utils/kidsCommit.ts :: member field `unavailableDates` in member read",
    "app/utils/memberAvailabilityCommit.ts :: member _rev in member read",
    "app/utils/memberAvailabilityCommit.ts :: member field `unavailabilityNotes` in member read",
    "app/utils/memberAvailabilityCommit.ts :: member field `unavailableDates` in member read",
    "app/utils/memberCommit.ts :: member _rev in member read by id",
    "app/utils/memberPasswordCommit.ts :: member _rev in member read",
    "app/utils/memberPasswordCommit.ts :: member _rev in member read by id",
    "app/utils/memberPasswordCommit.ts :: member field `passwordHash` in member read",
    "app/utils/push.ts :: member field `deviceTokens` in member read",
    "app/utils/push.ts :: member field `disabled` in member read",
    "app/utils/push.ts :: member field `notifPrefs` in member read",
  ],
  fragment: [
    "app/api/me/push-token/route.ts :: deviceTokens[token == \"\u00010\u0002\"]",
    "app/utils/push.ts :: deviceTokens[token == \"\u00010\u0002\"]",
  ],
  writer: [
    "app/api/activity/ping/route.ts :: set of member field(s) lastSeen",
    "app/api/me/push-token/route.ts :: setIfMissing of member field(s) deviceTokens",
    "app/utils/kidsCommit.ts :: set of member field(s) unavailableDates,unavailabilityNotes",
    "app/utils/memberAvailabilityCommit.ts :: set of member field(s) unavailableDates,unavailabilityNotes",
    "app/utils/memberPasswordCommit.ts :: set of member field(s) passwordHash",
    "app/utils/memberPhotoCommit.ts :: image asset upload outside the song cover modules (I8)",
    "app/utils/memberPhotoCommit.ts :: set of member field(s) profilePhoto",
    "app/utils/notifPrefsCommit.ts :: setIfMissing of member field(s) notifPrefs",
    "app/utils/themePrefCommit.ts :: set of member field(s) themePref",
    "auth.ts :: set of member field(s) googlePhotoUrl",
  ],
  create: [
    "app/utils/adminChatServer.ts :: createIfNotExists of adminChatUsage at a root id",
    "app/utils/appKidsDoor.ts :: create of an unnamed type at a root id",
    "app/utils/calendarFeedCommit.ts :: createIfNotExists of calendarFeed at a root id",
    "app/utils/kidsCommit.ts :: create of kidsPair at a root id",
    "app/utils/memberPasswordCommit.ts :: create of an unnamed type at a root id",
  ],
  photo: [],
};
