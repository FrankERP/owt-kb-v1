# Review log: native «Oasis Kids» (K1 + K2)

Tier: CRITICAL, derived from the ladder: the phone becomes a client of the four Kids production writers in
`kidsCommit.ts` (a whole-Sunday serializer that clears omitted seats and changes a published Sunday for every volunteer,
pair create/edit, and a wholesale availability writer shared with the member's own doors), with a new member-token root
and a stale check added in front of a writer that has none. Two sequential fresh approvals on unchanged bytes required.
Reviewers: fresh Fable 5.2 agents, one at a time, each given an immutable snapshot and its SHA-256, the reviewer brief,
the repository at the spec's commit and Frank's requirement.

| Round | Spec commit | Snapshot SHA-256 | Verdict | Streak |
|---|---|---|---|---|
| 1 | `9b42aeb9` | `782cd0d6600ea9279ba9e5071cb22831c28eacebded1172f635194b7d90a15b1` | CHANGES_REQUIRED | 0 |

## Round 1 — one blocker, FIXED

1. A Kids manager who is not a Kids member lost the planner: the web shows Kids to `inKids || managesKids` and lands
   such a manager on `/kids/admin` (`navSections.ts`), but the phone cannot see management (`me` had no
   `managesMinistries`) and K1's door needs membership. FIXED: D0 — `me` gains `managesMinistries`, the tab follows the
   web's rule, the planner is the root for a manager who is not a member, tab tests.

Non-blocking adopted: `appKidsDoor` in `deliveryCapableImports.ts` (the scan follows no import) and D3 moved to the
read module; the fresh access re-read cites M-D1 with its 401; pairs whose member left Kids keep two slots (`null`) and
stay in the pool as on the web; the save loop continues past a failure and a re-read never discards on-screen seats;
a server-computed `order` replaces the twin's ICU tie-break; `readKidsSunday`'s key and a `duplicate` refusal; the
last 50 fingerprints; D4b/D4c answers carry no document; the member query shared from one module; RootView's
single-destination branch; the month change asks; the member-edit warning.
| 2 | `35040705` | `4bd348d96fba66b0ebfb7ec28dccf813cfe1f03cf3a5936cfa1f4f5d1c466a8c` | APPROVED | 1 |
| 3 | `35040705` | `4bd348d96fba66b0ebfb7ec28dccf813cfe1f03cf3a5936cfa1f4f5d1c466a8c` | APPROVED | 2 |

## Rounds 2 and 3 — APPROVED twice on the same bytes

No blockers. Their non-blocking notes became amendments A1–A17 (the D0/D6 tab wording, `me` pins and
`profileLanded`, note sanitising, the door's own caller pin, the fairness-clock pin, one `isSunday`, 503 answers,
the ex-member overlap mark, the empty-Sunday rule, release order and rollback, acceptance residue, the 50-fingerprint
window, the second copy table, wording, the profile button, snapshot names).
