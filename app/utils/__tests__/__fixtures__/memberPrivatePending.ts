// The member reads and writes that R1 has not converted yet (the ratchet in memberPrivateGuards.test.ts).
// Generated once from the guards on 2026-12-16; every conversion removes its lines, and the guard
// fails on a line that no longer matches. Must be empty before the release that runs the copy.
// Regenerate only to shrink: MEMBER_GUARD_DUMP=1 npx vitest run app/utils/__tests__/memberPrivateGuards.test.ts

export const MEMBER_PRIVATE_PENDING: Record<string, string[]> = {
  writer: [],
  reader: [],
  create: [],
  fragment: [],
  photo: [],
};
