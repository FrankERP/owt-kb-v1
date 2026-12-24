// Native-app sign-in state — document contract: type names, `_id` prefixes and
// field names only. NO IMPORTS, by design (spec 2026-11-19 D6, the pattern of
// `app/mcp/oauth/documentTypes.ts`): the two Sanity schema files
// (`sanity/schemas/appAuthGrant.ts`, `sanity/schemas/appAuthCodeRedemption.ts`)
// import this module, and the embedded Studio bundles every schema file into a
// browser build — `app/appAuth/*` pulls in `jose` and `node:crypto`, which must
// never reach it. `app/appAuth/__tests__/appAuthStatic.test.ts` asserts this
// file has no `import`.

export const APP_AUTH_GRANT_TYPE = "appAuthGrant";
export const APP_AUTH_CODE_REDEMPTION_TYPE = "appAuthCodeRedemption";
export const APP_GRANT_ID_PREFIX = "appAuthGrant.";
export const APP_CODE_REDEMPTION_ID_PREFIX = "appAuthCode.";

/** Every field an `appAuthGrant` may carry besides `_id`/`_type`, in field order. */
export const APP_GRANT_FIELDS = [
  "sub",
  "clientId",
  "platform",
  "origin",
  "createdAt",
  "lastRefreshAt",
  "currentRefreshJti",
  "previousRefreshJti",
  "revoked",
  "revokedAt",
  "revokedReason",
] as const;
export type AppGrantField = (typeof APP_GRANT_FIELDS)[number];

/** The same names keyed by themselves, for the schema's `name:`. */
export const APP_GRANT_FIELD = {
  sub: "sub",
  clientId: "clientId",
  platform: "platform",
  origin: "origin",
  createdAt: "createdAt",
  lastRefreshAt: "lastRefreshAt",
  currentRefreshJti: "currentRefreshJti",
  previousRefreshJti: "previousRefreshJti",
  revoked: "revoked",
  revokedAt: "revokedAt",
  revokedReason: "revokedReason",
} as const satisfies Record<AppGrantField, AppGrantField>;

/** Every field an `appAuthCodeRedemption` may carry besides `_id`/`_type` (the id holds the hashed jti). */
export const APP_CODE_REDEMPTION_FIELDS = ["redeemedAt"] as const;

export const APP_CODE_REDEMPTION_FIELD = { redeemedAt: "redeemedAt" } as const;

/** The two app clients and the platform each one is. */
export const APP_PLATFORMS = ["ios", "android"] as const;

// ── Native push devices (N-P1, spec 2026-12-09 D2) ─────────────────────────
// One private document per FCM registration token: `appPushDevice.<sha256hex(token)>`.
// Written ONLY by `app/utils/appPushDeviceCommit.ts` (`pushDeviceCoverage.test.ts`).

export const APP_PUSH_DEVICE_TYPE = "appPushDevice";
export const APP_PUSH_DEVICE_ID_PREFIX = "appPushDevice.";

/** Every field an `appPushDevice` carries besides `_id`/`_type`, in field order. */
export const APP_PUSH_DEVICE_FIELDS = ["member", "grantId", "origin", "platform", "token", "createdAt", "updatedAt"] as const;
export type AppPushDeviceField = (typeof APP_PUSH_DEVICE_FIELDS)[number];

export const APP_PUSH_DEVICE_FIELD = {
  member: "member",
  grantId: "grantId",
  origin: "origin",
  platform: "platform",
  token: "token",
  createdAt: "createdAt",
  updatedAt: "updatedAt",
} as const satisfies Record<AppPushDeviceField, AppPushDeviceField>;

// ── Avisos: a member's notification history (N-N1, spec 2026-12-11 D3/D4) ──
// One private document per push send, `memberNotice.<uuid>`, and one private read state per member and
// origin, `memberNoticeState.<originKey>.<memberId>`. Written ONLY by `app/utils/memberNoticeCommit.ts`
// (`memberNoticeWriters.test.ts`); `scripts/cleanup-member-notices.mjs` is the one exception (a rollback).

export const MEMBER_NOTICE_TYPE = "memberNotice";
export const MEMBER_NOTICE_ID_PREFIX = "memberNotice.";
export const MEMBER_NOTICE_STATE_TYPE = "memberNoticeState";
export const MEMBER_NOTICE_STATE_ID_PREFIX = "memberNoticeState.";

/** Every field a `memberNotice` carries besides `_id`/`_type`, in field order. */
export const MEMBER_NOTICE_FIELDS = ["origin", "ministry", "kind", "title", "body", "path", "createdAt", "recipients"] as const;
export type MemberNoticeField = (typeof MEMBER_NOTICE_FIELDS)[number];

export const MEMBER_NOTICE_FIELD = {
  origin: "origin",
  ministry: "ministry",
  kind: "kind",
  title: "title",
  body: "body",
  path: "path",
  createdAt: "createdAt",
  recipients: "recipients",
} as const satisfies Record<MemberNoticeField, MemberNoticeField>;

/** Every field a `memberNoticeState` carries besides `_id`/`_type`, in field order. */
export const MEMBER_NOTICE_STATE_FIELDS = ["member", "origin", "readBefore", "readIds"] as const;
export type MemberNoticeStateField = (typeof MEMBER_NOTICE_STATE_FIELDS)[number];

export const MEMBER_NOTICE_STATE_FIELD = {
  member: "member",
  origin: "origin",
  readBefore: "readBefore",
  readIds: "readIds",
} as const satisfies Record<MemberNoticeStateField, MemberNoticeStateField>;
