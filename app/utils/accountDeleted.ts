// app/utils/accountDeleted.ts
//
// AD1 D4 (spec 2026-12-15-account-deletion-design.md): a member who deleted their own account stays as an
// «Exmiembro» placeholder (`accountDeletedAt` on their profile), so the seats they held keep a name. This
// module is the one shared answer to "is this the placeholder?" and the one sentence every writer answers
// when asked to bring it back.
//
// NEUTRAL (ADR-0028): no I/O, no `server-only`, no "use client". The admin people panel (a client
// component), the rules translation (neutral) and the server writers all import it.

/** The 409 every writer answers for a placeholder: the admin form, the app door, the chat, Kids. */
export const ACCOUNT_DELETED_REFUSAL = "Esta cuenta se borró a petición de la persona; crea una nueva si vuelve.";

/**
 * The machine code beside the sentence. Not `account_deleted`: that is the 401 the person's OWN session
 * gets (`inactiveAppResponse`), and the iPhone reads it as «your account is gone». An admin refused here
 * is still signed in.
 */
export const ACCOUNT_DELETED_CODE = "member_deleted";

/** The 409 body the writers answer: the sentence and its code. */
export function accountDeletedBody(): { error: string; code: string } {
  return { error: ACCOUNT_DELETED_REFUSAL, code: ACCOUNT_DELETED_CODE };
}

/**
 * Whether a member row (read through `memberFields([... "accountDeletedAt" ...])`) is a deleted account's
 * placeholder. The same test `accessFromDoc` makes: a non-empty string. Anything else (absent, null, a
 * wrong type) is a living member, so a read that forgot the field fails open to "show them", never to
 * "hide someone real".
 */
export function isAccountDeleted(row: unknown): boolean {
  if (!row || typeof row !== "object") return false;
  const v = (row as { accountDeletedAt?: unknown }).accountDeletedAt;
  return typeof v === "string" && v !== "";
}

/**
 * The rows a person browses as a list of people: every row but the placeholders. Applied AFTER the shared
 * read (D4): the shared rosters (`adminMembersQuery`, the rules roster) keep the placeholder, so a seat it
 * holds shows «Exmiembro», never a raw id.
 */
export function withoutDeletedAccounts<T>(rows: readonly T[]): T[] {
  return rows.filter((r) => !isAccountDeleted(r));
}
