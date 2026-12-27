# Sign-in: a limit per network, and no leaked passwords

**Requirement (Frank, 2026-12-27, after a post about AI-made logins):** «Agrega lo que falta»: limit
sign-in attempts per IP as well as per account, and refuse passwords that appear in known leaks.

**Constraints:** the whole team may sign in from one church wifi or one mobile carrier address at the same
time; good sign-ins must not spend the limit; the IP is personal data; nothing that costs money; nobody who is
already signed in is signed out or made to change a password; the phone apps already installed must show
something a person understands.

## Today

- `auth.ts` `authorize`: looks the member up by email; no member or no hash returns null at once, uncounted
  and without a bcrypt compare. Otherwise `checkPasswordLimited` (`accountStepUp.ts`): 5 per 15 minutes per
  member, reserved before the compare on `passwordAttempts.<memberId>` (`reserveAttempt`, `ifRevisionId`).
- No limit per IP. One address can try 5 passwords on every account, and any number on unknown emails; an
  unknown email answers faster and never locks, so it also tells who has an account.
- `passwordHash` is written by `setOwnPassword` and `setMemberPasswordAsAdmin` (`memberPasswordCommit.ts`),
  reached by four routes, and by `scripts/set-password.ts`. Rule: 8 characters.

## Slice A — the network limit (critical: auth boundary, concurrency)

New `app/utils/signInLimit.ts`, new private type `signInAttempts` (dotted ids, hidden, read-only in Studio).

**A1 Address.** `networkOf(headers)`: `x-vercel-forwarded-for`, else `x-real-ip` (Vercel documents both as
identical to `x-forwarded-for`, which it overwrites). Last entry if a list. Must pass `net.isIP`. IPv4-mapped
IPv6 becomes IPv4; IPv6 is cut to its /64. `x-forwarded-for` itself is never read; the address is never logged.

**A2 A fixed set of counters, never one per visitor.** The address picks one of 256 buckets:
`HMAC-SHA256(NEXTAUTH_SECRET, "sign-in-network:" + window + ":" + network) mod 256`, with fixed 15-minute
windows. Document `signInAttempts.net-<bucket>-<window mod 2>`: `window`, `failed`, `pending`. What is stored is
a bucket number and two counts: no address, coded or not, so there is nothing to expire and nothing personal in
the nightly copy. Two networks may share a bucket for one window (then they share its budget); the window inside
the HMAC moves them apart in the next. **At most 512 of these + 128 of A7 = 640 documents for ever**, whatever
the traffic (the dataset holds about 6,700 of the free plan's 10,000): the documents are reused, not deleted.

**A3 One rule: `2 × failed + pending ≤ 60`.** `pending` = being compared now; `failed` = wrong answers. A wrong
answer weighs two and one in flight weighs one, so
- with no mistakes 60 people can be signing in at once. Sanity takes 25 writes a second from one server, so a
  larger burst waits its turn on a 429 (up to about 6 s) before it is told to try again;
- at 30 wrong answers nothing more is compared until the window ends;
- N parallel guesses, however sent, never get more than 60 compares in a window (all 60 at once from zero).
Reserve, before the compare, in up to 6 tries: read the document; if the rule leaves no room, refuse without
writing; if it is absent, `create` with `pending: 1`; if it holds an older window, `patch.ifRevisionId(rev).set`
to this window with `failed: 0, pending: 1`; if it holds this window, `patch.inc({pending: 1})` with no revision,
so a crowd does not lose races against itself, and judge the returned document (over the rule: give back, refuse). A 409 reads
again after about 40 ms; a 429 waits about 300 ms, then 600, and so on, with jitter. A window's document is only reset two windows later, so a
late settle never touches another window's counts.

**A3b The account's own lock is read first.** Before a place is taken, one read of the account's (or shadow's)
counter: already used up → `TooManyAttempts`, with no write at all. Without it, insisting on a locked account
would write twice per try, without limit and at no cost, and fill `pending` for everyone on the same network. The
reservation stays the authority for whatever changes in between.

**A4 Settle, always, in a `finally`.** Wrong password or unknown email: `inc({pending: -1, failed: 1})`. Right
password, a refusal by the account's own counter, an outage, a throw: `inc({pending: -1})`. A success never lowers
`failed`: holding one real account must not clear the count. A refusal by the account counter compared nothing,
so one person insisting on a locked account cannot lock the church's wifi. Sent again only on a 409 or a 429 (nothing
was written), never after a timeout; a settle that is lost leaves one unit of weight until the window ends, and never fails a sign-in.

**A5 Why 30.** Six people must use up their own five wrong tries within the same 15 minutes. Fixed windows let
an attacker use two budgets back to back around a boundary; the steady rate stays 30 per 15 minutes.

**A6 Answers and failure.** `failed ≥ 30` → throw `TooManyFromNetwork`: «Demasiados intentos desde esta
conexión. Espera 15 minutos o entra con Google.» No room only because of `pending`, or a counter that cannot be
read or written → `Unavailable` («No pudimos revisar tu contraseña. Intenta de nuevo.»), the answer the account
counter already gives; Sanity down already means nobody signs in. `NODE_ENV=development`: allowed when the counter
fails, as today. No usable address on Vercel: allowed under the account counter, with one fixed `console.error`
(it mails, ADR-0099): a shared «no address» counter would lock out everyone if the header ever changed, and a
client cannot cause it. Google sign-in and open sessions are untouched. The apps sign in through this same page.

**A7 Unknown email or no password.** `checkUnknownAccount(email, password)`: the same reserve + bcrypt compare as
a real account, on a shadow counter picked from 128 (`signInAttempts.none-<HMAC("sign-in-account:" +
lower(trim(email))) mod 128>`) and a constant cost-12 hash of a discarded random value; never a success. Same
answers, same I/O, same compare time. Accepted: strangers sharing a shadow counter may see «demasiados intentos»
early. Filling all 128 takes about 640 wrong tries
from some 22 networks; until those windows end, an email nobody has then answers «demasiados intentos» at the
first try and a real one does not. Far better than today, when the first answer already told. `reserveAttempt`/`resetAttempts` keep their
signatures and documents; their body becomes `reserveOn(target, now)`, shared, which also waits and retries on 429.

**A8 Input.** Email and password must be strings (NextAuth accepts a JSON body), checked before any read.

**A9 Tests.** On the fake lake: 40 right passwords at once from one network all pass and leave `pending: 0,
failed: 0`; 200 wrong ones at once over many accounts give at most 60 compares; the 31st wrong one after another
is refused; a success does not lower `failed`; a locked account does not raise it; settle on a throw; window
rollover and reuse of the document; 640 as the most documents after thousands of made-up emails and addresses;
IPv4-mapped, /64, list and garbage addresses; no address in any document or log; known/unknown email give the
same sequence of answers and calls. On dev: one wrong and one right sign-in in a browser. **Rollback:** revert the
PR; the leftover documents are read by nothing.

## Slice B — leaked passwords

`app/utils/leakedPassword.ts`: SHA-1 in this process, the first 5 hex characters to
`https://api.pwnedpasswords.com/range/` with `Add-Padding: true`, compare the suffixes here; count 0 is padding.
2 s timeout; any failure answers `unknown`. Called inside `setOwnPassword` (after the length check, before the
reservation) and `setMemberPasswordAsAdmin`, so all four doors have it; and in the script (the module does
not import `server-only`). `leaked` refuses with 400 and Spanish words in `error`, which the installed apps already
show; the two admin routes branch on the writer's `code` before their 404; `unknown` accepts with a fixed
`console.warn`. Not checked at sign-in. The admin sheet on the web shows the server's words instead of its
generic line. `/privacidad` says, in one sentence, that this question is asked and what it sends. Tests stub the
request; none reaches the network.

## Docs

ADR-0108 (network limit) and ADR-0109 (leaked passwords), `AUTH_AND_SECURITY.md`, `DATA_MODEL.md`,
`API_REFERENCE.md`, `SECRETS.md` (one more use of `NEXTAUTH_SECRET`; rotating it only reshuffles the buckets),
the project rules, and the type lists (Studio, account deletion, public exposure).

## Rejected

Vercel firewall rule (Hobby: one rule, 10-minute window at most, counts good sign-ins too, per region); one document per address or per
unknown email (anyone could fill the dataset, and it needs a cleanup); a local
list of common passwords; refusing when the leak service is down.
