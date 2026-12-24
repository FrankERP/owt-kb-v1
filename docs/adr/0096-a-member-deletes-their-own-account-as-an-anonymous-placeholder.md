# ADR-0096: A member deletes their own account, which becomes an anonymous placeholder

**Date:** 2026-12-17 · **Status:** Accepted (AD1; spec `docs/superpowers/specs/2026-12-15-account-deletion-design.md`)

## Context

Apple's App Review guideline 5.1.1(v) requires an app that lets people create or hold an account to let
them delete it from inside the app. Backstage had no way to do it: an admin could disable a member or delete
one nobody references, and almost every member is referenced by past services (strong references from the
role documents), so a plain delete fails for nearly everyone. Deactivation keeps the name, email, password
hash and photo, and Apple says deactivation is not deletion. Frank chose to keep the team's history (past
services keep their seats). Member data already lives in hidden documents (ADR-0095).

## Decision

- **`POST /api/app/v1/me/delete-account`** (`{ "confirm": "delete-account" }`): the session guard first,
  then a sign-in in the last 10 minutes, then the body; the person deleted is always the session's own.
  A super-admin is refused (403 `super_admin`): another super-admin removes the role first, which keeps
  5.1.1(v) met for them too, and the last super-admin cannot lock the church out.
- **One orchestrator, `memberSelfDeleteCommit.ts`**, that writes no member field and no private record
  itself. Step A only reads. Step B is ONE transaction: the profile becomes a placeholder
  (`member_name` «Exmiembro», `disabled`, `accountDeletedAt`, empty `memberType`, role member, a slug
  from a hash of the id; every other stored key unset, key-driven) through `addAccountDeletion` in
  `memberPrivateWrite.ts`, the photo document is deleted, and, only when a rule names the person, a
  targeted rules patch (`memberRuleCleanupPatch`) removes the person's items under the rules' `_rev`.
  Step C runs after the response: the rules re-check, then each private record through its owner's new
  delete function (fairness names, admin chat usage, login events, calendar feed, password limiter,
  activity, push devices, notice state, backups), a second pass after the 30 s access cache, and a hard
  delete only when every step succeeded and no fairness record lists the person.
- **Nothing is erased before the commit.** Otherwise anyone with a recent session could reset the
  password limiter, the chat's spend cap and the sign-in audit at will by making step B fail.
- **The session ends with its own signal.** `accessFromDoc` treats `accountDeletedAt` as inactive (even
  if `disabled` were cleared) and every app refusal says `account_deleted` through one helper,
  `inactiveAppResponse`; the token route says `account_deleted` too. App and MCP grants are not revoked:
  they name only an id and are useless for a deleted account. The phone keeps a «delete sent» mark so a
  hard-deleted account (no document, so no code) still shows «Tu cuenta se eliminó.».
- **The placeholder stays dead.** Every member write refuses it (`MemberDeletedError` in the writer; the
  admin doors answer 409), the rules write refuses a rule naming it, and the lists people browse leave it
  out while shared rosters keep it, so a seat it holds shows «Exmiembro» and never a raw id.
- **A daily sweep** in the service-reminders cron deletes any leftover photo or backup of an older
  deletion first, then redoes step C for the last 7 days, re-applies the placeholder patch when a field
  came back, and, a day after the deletion, tries the hard delete that step C could not reach (its 60 s
  can run out, and one failed erasure skips it).
- **Never during a migration window.** While the public stub still holds fields (ADR-0095: copied, not
  yet sealed), the door answers 503 with nothing written and the backup delete refuses: the backup is
  what `seal` compares the stub against, so deleting it would leave the stub's fields public for good.

## Rejected

- **A hard delete only:** fails for nearly everyone who served.
- **Deactivation only:** keeps every personal field; Apple does not accept it.
- **Deleting the profile and keeping only the stub:** every reader falls back to the stub, which would
  read as an ACTIVE member with no name, and the app grants would keep working.
- **Rewriting past services to drop the person:** a writer of every role document, and it changes the
  team's history, which Frank chose to keep.
- **The rules writer's full chain for the rules cleanup:** it re-parses every rule, so any other broken
  rule would refuse the write and block a deletion Apple requires to work.
- **Erasing the private records first:** the abuse described above.

## Consequences

- Kept after a deletion: message texts the person wrote in shared threads, their seats in past services
  (as «Exmiembro»), the days in fairness records' `blocks`, aviso texts up to 400 days, and Sanity's own
  document history. A phone that already loaded the photo keeps it until its private cache expires; a Kids
  pair's name may carry the person's name (none exists in production, 2026-12-17).
- A month already registered keeps the person in its record, so an Auto run again for that month may seat
  «Exmiembro»; the admin reassigns the seat as for anyone who left.
- A step-B commit whose answer is lost answers 503; a retry within the access cache's 30 s answers 200,
  after that the person gets `account_deleted`, and the cleanup is the sweep's (up to a day).
- The phone keeps its «delete sent» mark through any success for 35 s after a lost answer, because
  other server instances may still answer from the 30 s access cache.
- Older iPhone builds and Android do not know `account_deleted` and sign out through the
  `invalid_token`/`invalid_grant` path without the line.
- Undoing this (removing the door) breaks App Review. Removing `accountDeletedAt` from the access read or
  from `MEMBER_FIELDS` would bring a deleted account back to life on its old grants.

## Addendum 2026-12-24: the admin's «Eliminar» takes the sign-ins with the person

`loginEvent.member` is a strong reference, so «Eliminar» in Personas refused anyone who had ever signed in as
«tiene historial», with no service or proposal to their name (found when Frank could not delete a disabled member).
`deleteMember` now deletes the person's `loginEvent` documents, data documents and stub in ONE transaction, the
sign-ins first. When Sanity refuses it, real history is the reason, nothing was deleted, and the message counts it.

Rejected:

- **Erasing the sign-ins first and then deleting:** a person with real history would lose their audit trail and
  still be there.
- **Making the reference weak in the schema:** stored documents keep the strong reference they were written with,
  so it needs a rewrite of every production sign-in, and the rows would outlive the person with their email.
- **Turning the person into «Exmiembro» as the self-deletion does:** that exists for people whose seats must keep
  a name. Somebody with no history would leave a placeholder for nothing.
- **Checking for history first and then deleting:** a service saved in between would be missed. Sanity's own
  refusal of a strong reference cannot be raced.

A `fairnessMonth` holds a WEAK reference, so Sanity does not protect it. The strong sign-in reference used to hide
that; now `deleteMember` refuses while a record of the current month or a later one lists the person, because an
Auto run again for that month would seat an id with no document. A past record already stores the name it shows.

The same accident protected super-admins: the web's «Eliminar» on their own row was only ever refused by their
sign-ins. The web DELETE now refuses the caller's own id (409 `member_is_self`), as the app's door does, so an
enabled super-admin always remains.

Left as they were: `deleteMember` cleans the solver's pools but not a rule that names the person (Auto then refuses
and says so, and the admin removes the rule), and the person's weak private records (push devices, password counter,
calendar feed, chat usage, notice state) stay as unreadable leftovers.
