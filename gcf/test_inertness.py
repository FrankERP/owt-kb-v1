"""
Inertness guards for the pinned-assignments delivery (spec
docs/superpowers/specs/2026-09-15-solver-pinned-assignments-design.md §7, §9).

The solver serves production AND dev from one Cloud Function, deployed from `main`
with no `preview` rehearsal. What makes a solver change safe to ship that way is that
a request with no `pinned` key builds the SAME MODEL and runs the SAME SEARCH it did
before — so these literals were frozen from the code as it stood before pins existed,
and a change is measured against the past rather than against itself.

GOVERNANCE — the literals move for different reasons (spec §7; docs/CI.md has the table):

  STAGE_A_FINGERPRINTS  moves with Stage A's model or search parameters. Legitimate
                        re-capture: an ortools pin bump, in a PR that changes nothing
                        else. NOT a runner-image change: the fingerprints are
                        machine-independent, so a new image is no excuse for a red one.
  LADDER_FINGERPRINTS   also moves with the OBJECTIVE (compute_priority_weights feeds it;
                        Stage A never enters that branch). Legitimate re-capture: the
                        above, plus a deliberate, reviewed objective change.
  IDENTITY_FINGERPRINTS the LADDER's causes, over eight request shapes (the trailing-
                        Saturday guard, below): the same re-capture, and a red one in a PR
                        that claims non-trailing requests unchanged is a finding.
  TRAILING_FINGERPRINTS the LADDER's causes, over one request that names the trailing
                        Saturday (below): the same re-capture.
  GOLDEN_SCHEDULE       also moves with how ortools breaks a tie on the runner. The
                        above, plus a runner-image change — check the CI log's "Runner
                        Image" group against CAPTURED_ON before calling a red a finding.

A red FINGERPRINT inside a PR that claims the pinless path unchanged — the pinned-
assignments PR is one — is a FINDING, and gets explained, never re-captured.

Re-capture: a fingerprint's failure message already prints the actual value (assertEqual
shows both sides). The golden: set GOLDEN_SCHEDULE to None and push — in CI the test then
FAILS with the captured schedule in its message (a golden left at None must never pass the
required gate); commit it with the runner image it came from.

One blind spot, by construction: an objective term with a ZERO coefficient that adds no
variable and no constraint is dropped from the proto and invisible to every guard here.
"""

import hashlib
import json
import os
import platform
import unittest

from ortools.sat.python import cp_model

import owt_solver_v2 as mod

# The fixture every literal below was captured on: make_config(seed=s) from
# test_owt_solver_v2.py as it stood on 2026-09-25, FROZEN here so that editing that
# shared fixture for an unrelated test cannot redden a guard whose red means "the
# pinless path moved". The budget is this file's own: if a slow runner trips an
# OPTIMAL precondition, raise INERTNESS_BUDGET_SECONDS (clamped to 30 s by the solver),
# never drop the assertion. The time limit is not part of any fingerprint.
INERTNESS_BUDGET_SECONDS = 10


def frozen_config(seed):
    return {
        "weeks": 4, "weekends_with_saturday": [2, 4],
        "sunday_leads": ["Frank", "Gali", "Marisela", "Romina", "Luli", "Hans", "Jaime",
                         "Mau", "Naye", "Lia", "Pía L"],
        "saturday_leads": ["Lilí"], "support": [],
        "dsl_rules": [
            "Frank !in Sat.* & !in Sun.BGV & !in Sun.Choir & fairness_exempt",
            "Mau !in Sat.* & !in Sun.BGV & !in Sun.Choir & fairness_exempt",
            "Gali !in Sat.* & !in Sun.Choir & fairness_slack 1 & Sun.BGV <= {weeks-2}",
            "Lilí !with Naye on *.LeadBGV",
            "Hans !with Lilí on *.Lead",
            "Naye !with Hans on *.Lead",
            "Jaime !with Hans on *.BGV",
            "Jaime !with Hans on *.Lead",
            "any_of(Hans,Jaime) on Sun.BGV each_week",
        ],
        "history": [], "seed": seed,
        "solver_max_time_seconds": INERTNESS_BUDGET_SECONDS,
        # The solver's own ceiling, so raising INERTNESS_BUDGET_SECONDS can never make the
        # shared 40 s deadline cut the ladder short. It only feeds max_time_in_seconds,
        # which the fingerprints strip.
        "solver_total_budget_seconds": 110,
    }


# sha256 over a solve's model — str(model.Proto()), the protobuf TEXT format; CpModel
# .Proto() on ortools 9.15.6755 has no SerializeToString — plus its solver parameters
# with max_time_in_seconds stripped (it varies with the shared deadline). The
# parameters are what make it "the same search", not only the same model: branching,
# seed and worker count live there, not in the proto. Measured identical on the Linux
# runner and on macOS, at budgets of 1 to 30 s, across PYTHONHASHSEED values.
#
# STAGE_A is the first solve, and machine-independent unconditionally: it depends only
# on the seed. LADDER is every solve after it, in order — the fairness ladder's passes up
# to and including the one that returned the month. Each carries Stage A's
# weighted_empty as a bound, so it is machine-independent only because Stage A proved
# OPTIMAL — asserted, not assumed. The intermediate passes' STATUSES are deliberately not
# frozen: a proof of infeasibility may time out to UNKNOWN on a loaded runner, and the
# ladder moves on identically either way.
STAGE_A_FINGERPRINTS = {
    1: "bb99f7f44d87bf9fe4022fc2ce450ccdb3209c509c96abb72349ecfaa2939f86",
    42: "b9128e45da2d2048de352a27b8c0ea77174acd76702f6cef7b4317379c305899",
    2024: "8484bc4be0b8aa68bf65703c3ee8a24d14b0e2efa3641378859eb2f320b72f9f",
}
LADDER_FINGERPRINTS = {
    1: [
        "7a0be3549c0d1e72e3e225db962af559e17597ed1174be26bc0e9132f2bb2f5d",
        "af3223e8778f3f0afadacbd64f624dff118464f1c09adc2ec0f730e5a7adc35e",
        "2fe3f8222ce668d2b663a5075060392640117811d4c28c1fe7e37c7722eaa8f6",
    ],
    42: [
        "4a01dc457e01a28c4e03f43bff72da54f12288464f138d4c34ddb0cd453bce86",
        "61234d2dd661ffad744c578ab4ca5b7d65ec680c221f0226c2ed1c92fa065f83",
        "f01718336eec3a37f7614a1e59987832ca2552da0e1908d931cb21f478b8521e",
    ],
    2024: [
        "d707d348955c9a7da2ba5cc6cae7234771d56a3139d67eb22a33dc4254a74416",
        "7554837689e885d6857cf6ead259ff0935a48595cb80c845f79620326344626d",
        "cd207c16ec5ea518f7131b38a058da7225dc7b0b9172961dbf203ef788fd2297",
    ],
}

# The platform the golden was captured on, and the only one that enforces it. OPTIMAL
# removes the wall clock, not every tie: measured 2026-09-25, macOS arm64 and the Linux
# x86_64 runner run the same statuses on seed 42 (OPTIMAL, INFEASIBLE, INFEASIBLE,
# OPTIMAL) — equal objective — and return schedules that differ in 7 of 16 role cells.
# Enforced everywhere, a runner-captured golden would be red on every developer Mac, so
# it skips off-platform — EXCEPT in CI, where a skip would leave the required gate green
# with the guard switched off, so there it fails instead. Capture mode fails in CI too.
GOLDEN_PLATFORM = ("Linux", "x86_64")
CAPTURED_ON = ("GitHub Actions ubuntu-26.04, runner image 20261214.36.1, Python 3.12.16, "
               "ortools 9.15.6755, protobuf 6.33.6 — PR #374, re-captured after the fixture name cleanup")

# The schedule frozen_config(42) returns on GOLDEN_PLATFORM, captured by the CI runner
# that enforces it, never by a laptop. None means capture mode: the test prints it —
# failing in CI, skipping elsewhere.
GOLDEN_SCHEDULE = {
    "1": {
        "Sunday": {"BGV": ["Hans", "Lilí", "Luli"], "Choir": ["Jaime", "Lia", "Naye"], "Lead": ["Frank", "Gali"]},
    },
    "2": {
        "Saturday": {"BGV": ["Hans", "Luli", "Marisela"], "Lead": ["Lilí", "Pía L"]},
        "Sunday": {"BGV": ["Jaime", "Naye", "Romina"], "Choir": ["Hans", "Lilí", "Pía L"], "Lead": ["Luli", "Marisela"]},
    },
    "3": {
        "Sunday": {"BGV": ["Hans", "Lia", "Pía L"], "Choir": ["Luli", "Marisela", "Naye"], "Lead": ["Jaime", "Romina"]},
    },
    "4": {
        "Saturday": {"BGV": ["Lia", "Pía L", "Romina"], "Lead": ["Lilí", "Luli"]},
        "Sunday": {"BGV": ["Gali", "Jaime", "Marisela"], "Choir": ["Naye", "Pía L", "Romina"], "Lead": ["Hans", "Lia"]},
    },
}

_TIME_LIMIT = "max_time_in_seconds"


def _search_fingerprint(solver, model):
    params = "\n".join(line for line in str(solver.parameters).splitlines()
                        if not line.startswith(_TIME_LIMIT))
    text = str(model.Proto()) + "\n--- solver parameters ---\n" + params
    return hashlib.sha256(text.encode()).hexdigest()


def _identity_fingerprint(solver, model):
    """
    _search_fingerprint without the model's `solution_hint`, for the identity class. Under
    pins Stage A is hinted with Solve 0's solution, and OPTIMAL proves Solve 0's violation
    COUNT minimal, not WHICH minimal solution it returned: among ties the search decides,
    so the hint is the machine's choice and would make that Stage A fingerprint
    platform-dependent. It only steers Stage A's search — it constrains nothing — so the
    model, objective and search parameters stay hashed; and Solve 0's own fingerprint,
    which carries no hint, stays guarded. A model with no hint hashes exactly as
    _search_fingerprint does (so w4-some still equals the STAGE_A and LADDER literals).
    """
    proto = model.Proto()
    shape = type(proto)()        # ortools 9.15's proto wrapper: copy_from/clear_*, not CopyFrom
    shape.copy_from(proto)
    shape.clear_solution_hint()  # and never READ shape.solution_hint after: that prints an empty block
    params = "\n".join(line for line in str(solver.parameters).splitlines()
                        if not line.startswith(_TIME_LIMIT))
    text = str(shape) + "\n--- solver parameters ---\n" + params
    return hashlib.sha256(text.encode()).hexdigest()


def _record(config, fingerprint_of=_search_fingerprint):
    """
    One request, solved: the response, and per solve its (fingerprint, status name,
    whether it carried an objective), in order. Every solve is recorded, because the
    fingerprints cover the whole ladder, not only the solve that returned the month.
    """
    original = cp_model.CpSolver.Solve
    solves = []

    def record(solver_self, model):
        fingerprint = fingerprint_of(solver_self, model)
        status = original(solver_self, model)
        solves.append((fingerprint, solver_self.StatusName(status), model.HasObjective()))
        return status

    cp_model.CpSolver.Solve = record
    try:
        res = mod.solve_from_dict(config)
    finally:
        cp_model.CpSolver.Solve = original
    return res, solves


_RUNS = {}


def _run(seed):
    """frozen_config(seed), solved once per process (see _record)."""
    if seed not in _RUNS:
        _RUNS[seed] = _record(frozen_config(seed))
    return _RUNS[seed]


class PinlessModelIsUnchanged(unittest.TestCase):
    """The primary guard: model and search identity, not output identity (spec §9)."""

    def test_stage_a_fingerprint(self):
        for seed, expected in STAGE_A_FINGERPRINTS.items():
            with self.subTest(seed=seed):
                _res, solves = _run(seed)
                self.assertEqual(
                    solves[0][0], expected,
                    "the pinless Stage A model or search changed — a finding to explain, "
                    "not a literal to update (see the module docstring)")

    def test_ladder_fingerprints(self):
        for seed, expected in LADDER_FINGERPRINTS.items():
            with self.subTest(seed=seed):
                _res, solves = _run(seed)
                self.assertEqual(
                    solves[0][1], "OPTIMAL",
                    "precondition: Stage A must prove OPTIMAL for its bound on the ladder "
                    "to be machine-independent — raise INERTNESS_BUDGET_SECONDS")
                trace = [(status, "objective" if has_objective else "no objective")
                         for _fingerprint, status, has_objective in solves]
                self.assertEqual(
                    [fingerprint for fingerprint, _status, _obj in solves[1:]], expected,
                    "the pinless ladder's models, objective, search or pass sequence "
                    "changed — a finding unless this PR is a deliberate, reviewed objective "
                    "change. One exception, and it looks like this: the sequence is ONE "
                    "pass longer, the pass expected to return shows UNKNOWN, and an extra "
                    "last pass with no objective returned instead — the returning pass "
                    f"timed out; raise INERTNESS_BUDGET_SECONDS. Solves: {trace}")


class PinlessOutputGolden(unittest.TestCase):
    """
    The second guard, and weaker: OPTIMAL removes the wall clock, not every tie, so a
    different CPU or ortools build can return another solution of equal value.
    """

    @classmethod
    def setUpClass(cls):
        cls.res, solves = _run(42)
        cls.statuses = [status for _fingerprint, status, _obj in solves]

    def test_the_returning_solve_proved_optimality(self):
        """
        The precondition that makes a golden meaningful: the time limit did not bind.
        A returning pass returns at once, so the LAST solve is the one that produced the
        month; both stage_a fall-throughs leave a non-OPTIMAL last status and go red
        here. If a loaded runner trips this, raise INERTNESS_BUDGET_SECONDS — never drop
        the assertion or the golden (spec §7).
        """
        self.assertTrue(self.res["ok"], self.res.get("error"))
        self.assertEqual(self.statuses[-1], "OPTIMAL", f"statuses: {self.statuses}")
        self.assertFalse(self.res["objective_skipped"], "the returning pass had no objective")

    def test_schedule_matches_the_golden(self):
        here = (platform.system(), platform.machine())
        in_ci = os.environ.get("GITHUB_ACTIONS") == "true"
        if GOLDEN_SCHEDULE is None:
            capture = (f"capture: platform={here} python={platform.python_version()} "
                       f"statuses={self.statuses} "
                       f"schedule={json.dumps(self.res['schedule'], sort_keys=True)}")
            if in_ci:
                self.fail(capture + " — commit it; a golden left at None must never pass "
                          "the required gate")
            self.skipTest(capture)
        if here != GOLDEN_PLATFORM:
            if in_ci:
                self.fail(f"CI now runs on {here}, not {GOLDEN_PLATFORM}: off-platform the "
                          "golden skips, which would leave the required gate green with it "
                          "switched off. Re-capture it on this platform (module docstring).")
            self.skipTest(f"the golden was captured on {GOLDEN_PLATFORM} and this is {here}; "
                          "an equal-objective tie can resolve differently across platforms")
        self.assertEqual(self.res["schedule"], GOLDEN_SCHEDULE,
                         f"captured on {CAPTURED_ON}")

    def test_new_response_fields_are_inert(self):
        """
        A pinless response carries pinned_honored 0, an empty pin_violations and no
        violation_ceiling_proven. pinned_honored is REQUIRED, not merely allowed to be
        0: its presence is how the client and the deploy check tell this solver from one
        that ignores `pinned`, and its absence is the deploy check's revert trigger
        (docs/SOLVER_AND_INFRA.md, "Verifying a Cloud Function deploy"). The pre-pin
        baseline in #100 had to accept absence; the pinned-assignments PR tightened it.
        """
        self.assertIn("pinned_honored", self.res)
        self.assertEqual(self.res["pinned_honored"], 0)
        self.assertEqual(self.res["pin_violations"], [])
        self.assertNotIn("violation_ceiling_proven", self.res)


# ─── The non-trailing identity guard (trailing-Saturday spec §5) ──────────────
#
# The trailing Saturday lets `weekends_with_saturday` name week `weeks + 1`. A request
# that does not name it must build the model it builds today, byte for byte — pinned or
# not, with or without history. STAGE_A and LADDER above prove that for one shape (the
# history-free, pinless seed fixture); these prove it for the shapes a real request can
# take, and were frozen from the solver BEFORE the trailing change, in their own commit,
# so the change is measured against the past rather than against itself.
#
# Each entry is every solve of one request, in order, Stage A included (and Solve 0
# first under pins). Same governance as LADDER_FINGERPRINTS: they move with Stage A's
# model or search parameters, or the objective — an ortools pin bump, or a deliberate,
# reviewed objective change, in a PR that changes nothing else. A red literal in a PR that
# claims non-trailing requests unchanged is a FINDING, never a re-capture.
#
# Machine-independent for the same reason the ladder is: each later pass carries the
# bounds the solves before it proved, so every solve BEFORE the ladder must prove OPTIMAL
# — asserted per shape, not assumed. That is Stage A, and under pins also Solve 0, whose
# violation count is the ceiling Stage A and the ladder inherit.
#
# One thing is NOT hashed, and it is the reason these use _identity_fingerprint and not
# _search_fingerprint: under pins Stage A's model carries `solution_hint`, Solve 0's own
# solution. OPTIMAL proves that solve's violation count minimal, not WHICH minimal solution
# it returned — a tie the machine breaks — so the hint is stripped. It only steers Stage
# A's search; Solve 0's own fingerprint, which has no hint, stays guarded.
def _history():
    """
    Three months of counts for six of the twelve names, in the shape buildSolveRequest
    sends: {total_counts, role_counts}. Role keys are ROLE_ORDER's — build_history_offsets
    ignores any other, and a history that named none would leave the model untouched.
    """
    def entry(roles_by_person):
        return {
            "total_counts": {p: sum(roles.values()) for p, roles in roles_by_person.items()},
            "role_counts": {p: dict(roles) for p, roles in roles_by_person.items()},
        }

    return [
        entry({"Romina": {"Sun.Lead": 1, "Sun.Choir": 1}, "Hans": {"Sun.BGV": 2},
               "Jaime": {"Sun.BGV": 1, "Sun.Choir": 1}, "Luli": {"Sun.Choir": 2},
               "Lilí": {"Sat.Lead": 1}}),
        entry({"Marisela": {"Sun.Lead": 2}, "Romina": {"Sun.BGV": 1, "Sun.Choir": 1},
               "Hans": {"Sun.Choir": 2}, "Luli": {"Sun.BGV": 1, "Sat.BGV": 1},
               "Lilí": {"Sat.Lead": 2}}),
        entry({"Marisela": {"Sun.Lead": 1, "Sun.BGV": 1}, "Romina": {"Sun.Lead": 1},
               "Jaime": {"Sun.Choir": 2}, "Hans": {"Sun.BGV": 1, "Sat.BGV": 1},
               "Lilí": {"Sat.Lead": 1, "Sat.BGV": 1}}),
    ]


def _pins():
    return [{"week": 1, "role": "Sun.Lead", "person": "Romina"},
            {"week": 2, "role": "Sat.BGV", "person": "Hans"}]


def _shaped(saturdays, weeks=4, rules=(), history=False, pinned=False):
    """frozen_config(1), varied in one request's worth of ways; a fresh dict every call."""
    config = frozen_config(1)
    config["weeks"] = weeks
    config["weekends_with_saturday"] = list(saturdays)
    config["dsl_rules"] = config["dsl_rules"] + list(rules)
    if history:
        config["history"] = _history()
    if pinned:
        config["pinned"] = _pins()
    return config


_WEEK_EXCLUSIONS = ("Romina !in week 3 *.*", "Lia !in week 2 Sat.*")

IDENTITY_SHAPES = {
    "w4-none": lambda: _shaped([]),
    "w4-some": lambda: _shaped([2, 4]),
    "w4-all": lambda: _shaped([1, 2, 3, 4]),
    "w5-all": lambda: _shaped([1, 2, 3, 4, 5], weeks=5),
    "w4-weekexcl": lambda: _shaped([2, 4], rules=_WEEK_EXCLUSIONS),
    "w4-history": lambda: _shaped([2, 4], history=True),
    "w4-pinned": lambda: _shaped([2, 4], pinned=True),
    "w4-pinned-history": lambda: _shaped([2, 4], history=True, pinned=True),
}

# Captured 2026-09-30 on the solver as it stood before the trailing change (macOS arm64,
# ortools 9.15.6755). The Stage A entry of each pinned shape was re-captured, still before
# any solver change, when the solution hint was left out of these hashes (see above).
# Setting it to None is capture mode: the test then fails with the literal to paste, and
# a literal left at None never passes the required gate.
IDENTITY_FINGERPRINTS = {
    "w4-none": [
        "9ac075c490aa4f8555efadb23c8d8178ff3342f61f3da189734efc817674acac",
        "12dcc0cfc07cc4ac76a2a1f58ec4743bba710b60aa3794b3e002fe2a4ba6272c",
    ],
    "w4-some": [
        "bb99f7f44d87bf9fe4022fc2ce450ccdb3209c509c96abb72349ecfaa2939f86",
        "7a0be3549c0d1e72e3e225db962af559e17597ed1174be26bc0e9132f2bb2f5d",
        "af3223e8778f3f0afadacbd64f624dff118464f1c09adc2ec0f730e5a7adc35e",
        "2fe3f8222ce668d2b663a5075060392640117811d4c28c1fe7e37c7722eaa8f6",
    ],
    "w4-all": [
        "855c0fcd17845aa0f07b1ab173f6f1792a9bd63dcbac682264b0e0fe0fc783ad",
        "21bf433fccbb2285247e1ce0109094fe8a7d8f632b020ef01d3fe81466639fd7",
        "e020cfb660850c9e1689211979ae06b9506a23be6efadb53b0f1a0bd0e44f620",
        "843f33a04bb01d9e4c4b386255ef5d9f73d405f1b048ad3327fa740aa333adb5",
        "4e765ae5a899a8176d8d6e21cebcdbdeb39782d4ab88ed28ccaed54b124ef99b",
        "256303db2faa00d1a8d2f19355b80c83d7455e11c6d7c70220845c92065e0090",
        "d6c622030ccf7f3f47c0e84513efe7b11e076befeadb5f17caa2b2ef05b05867",
        "10345e24b623ea7de3221b4211b93b14e9a03585864d24f7385ae84786729959",
    ],
    "w5-all": [
        "570c4f129474cd2f26892dab4fb1ece4d4e7d3997a847b4cd35128882728b078",
        "8a8f7c4f3ef5d4cc388dbaf91f6e16e6cb8c9ed7ce67c4fa276be53e80e28f0e",
        "1d774f078eac650b973dae703aae4ae9bc37f3dd79350a8aa780307d04104f60",
        "c1384ca51c72dc7abe9591702e3d406aee739c3df7e6622112813740dd12820b",
        "950e4801e9b59ea18d4a0bf71542eb4b5bfbe4005399b00084ef1b5a371f1805",
        "75319540b1fc96f0c8fad917d3805fa2b15e5d68230def75da335484c54bf7c7",
        "3cece2974abd44ca8e77958d1daaf9812a13b0a58307a2c22b280ad20f4a4ca7",
        "d08677f550d9322c2756335324c0b7a3bc0064babeef3b1911981d7ad5622639",
    ],
    "w4-weekexcl": [
        "a0dfbb3d4c829b10227f5b829524b19a8fea8ab243e1709965babbd3ba131c75",
        "00fcc61e218f9995b58b97e46405fbfab7ddcfd9207dcc0b280b39e013cb1c43",
    ],
    "w4-history": [
        "e7040498c2776921d30f3f32136d87a04ab144b4142989ff29dd5eedf270b088",
        "8d0edd76471c1cd0cb92fb8a9ecd48d44840571f2211a91c71a7e4187fbdbba0",
        "f3b02d543cee0eaaf09261553908623a603cabaf961d79e3591266c2ed703f68",
        "3b1b993d024d6c51ff75ef45507ca52e772ef9a80f1793102cfbd5b239a96619",
    ],
    "w4-pinned": [
        "9f5f9cc6488c909f4ad47dbe446a1b1e8f13700cdb8704ee57af9d7a7e4cd28e",
        "5fb93ee974485afd1675975f47eb73fcf81c361ed1e4f56de1f0fe878e7b9540",
        "959fa2040c601f32044363f01537957e6b221e623c278223912ae834e0172530",
    ],
    "w4-pinned-history": [
        "e7ed245f0ff278acdcc5aaea30c7896bbb5c5fe611e77d46b739b982f89b17da",
        "b642f6e45715d25cfa6155ea9a545f5f061c84c572f6ca746fcf1409ff45ea44",
        "8ed0074d09cd360ae4166b230c0b18de75130f2ff6b6e87e89288efb220fba8c",
    ],
}

_SHAPE_RUNS = {}


def _run_shape(name):
    """IDENTITY_SHAPES[name](), solved once per process (see _record)."""
    if name not in _SHAPE_RUNS:
        _SHAPE_RUNS[name] = _record(IDENTITY_SHAPES[name](), _identity_fingerprint)
    return _SHAPE_RUNS[name]


def _leading_solves(name):
    """How many solves come before the ladder and must prove OPTIMAL: Stage A, and
    Solve 0 ahead of it when the request pins (relaxation_enabled)."""
    return 2 if IDENTITY_SHAPES[name]().get("pinned") else 1


class NonTrailingModelIsUnchanged(unittest.TestCase):
    """The guard for the trailing Saturday: non-trailing requests build the model they did."""

    def test_the_solves_before_the_ladder_prove_optimal(self):
        for name in IDENTITY_SHAPES:
            with self.subTest(shape=name):
                _res, solves = _run_shape(name)
                statuses = [status for _fingerprint, status, _obj in solves]
                lead = _leading_solves(name)
                self.assertEqual(
                    statuses[:lead], ["OPTIMAL"] * lead,
                    "precondition: Stage A (and Solve 0 under pins) must prove OPTIMAL for "
                    "the bounds they hand the ladder to be machine-independent — simplify "
                    "this shape, or on a slow runner raise INERTNESS_BUDGET_SECONDS; never "
                    f"drop the assertion. Statuses: {statuses}")

    def test_identity_fingerprints(self):
        captured = {name: [fingerprint for fingerprint, _status, _obj in _run_shape(name)[1]]
                    for name in IDENTITY_SHAPES}
        if IDENTITY_FINGERPRINTS is None:
            body = "".join(
                f'    "{name}": [\n' + "".join(f'        "{fp}",\n' for fp in fingerprints) + "    ],\n"
                for name, fingerprints in captured.items())
            statuses = {name: [status for _fp, status, _obj in _run_shape(name)[1]]
                        for name in IDENTITY_SHAPES}
            self.fail(f"capture mode — paste as IDENTITY_FINGERPRINTS:\nIDENTITY_FINGERPRINTS = {{\n"
                      f"{body}}}\nstatuses: {statuses}\n"
                      "Commit it only from the solver as it stood BEFORE the trailing change, "
                      "with test_the_solves_before_the_ladder_prove_optimal green.")
        self.assertEqual(set(IDENTITY_FINGERPRINTS), set(IDENTITY_SHAPES),
                         "a shape and its literal must be added together")
        for name, expected in IDENTITY_FINGERPRINTS.items():
            with self.subTest(shape=name):
                self.assertEqual(
                    captured[name], expected,
                    "a request that does not name the trailing Saturday built a different "
                    "model, search or pass sequence — a FINDING to explain in a PR that "
                    "claims non-trailing requests unchanged, never a literal to re-capture "
                    "(see the governance note above IDENTITY_SHAPES)")

    def test_stage_a_fingerprint_ignores_solve_0s_tie_break(self):
        """
        Stage A's identity fingerprint does not follow Solve 0's tie-break.

        What _identity_fingerprint is for. Solve 0's OPTIMAL proves its violation count, not
        which minimal solution it returned, and Stage A is hinted with that solution. Re-solve
        w4-pinned with Solve 0's search randomized, which can return another minimal
        solution and so hint Stage A differently: Stage A's and the ladder's identity
        fingerprints must not move. (Hashed WITH the hint, Stage A's moved on 4 of the 5
        seeds tried, this one included.) Only the invariance is asserted, not that the
        hint differs, so the test cannot go red merely because a platform breaks the tie
        the same way twice.
        """
        if IDENTITY_FINGERPRINTS is None:
            self.skipTest("capture mode")
        original = cp_model.CpSolver.Solve
        seen = []       # per solve: (fingerprint with the hint, fingerprint without it)

        def with_solve_0_randomized(solver_self, model):
            if not seen:
                solver_self.parameters.search_branching = cp_model.RANDOMIZED_SEARCH
                solver_self.parameters.random_seed = 7      # measured: moves the hint
            seen.append((_search_fingerprint(solver_self, model),
                         _identity_fingerprint(solver_self, model)))
            return original(solver_self, model)

        cp_model.CpSolver.Solve = with_solve_0_randomized
        try:
            mod.solve_from_dict(IDENTITY_SHAPES["w4-pinned"]())
        finally:
            cp_model.CpSolver.Solve = original
        self.assertNotEqual(seen[1][0], seen[1][1], "Stage A under pins carries Solve 0's hint")
        self.assertEqual(
            [identity for _hinted, identity in seen[1:]], IDENTITY_FINGERPRINTS["w4-pinned"][1:],
            "Stage A's or the ladder's identity fingerprint followed Solve 0's tie-break "
            "instead of the model — the hint is back in the hash, or a pass now reads "
            "Solve 0's solution")

    def test_w4_some_is_the_seed_1_fixture(self):
        """
        w4-some is frozen_config(1) and nothing else, so its literal must be the seed-1
        literals above: a recorder or a shape that drifted from them would show here
        before it showed anywhere else.
        """
        self.assertEqual(IDENTITY_SHAPES["w4-some"](), frozen_config(1))
        if IDENTITY_FINGERPRINTS is not None:
            self.assertEqual(IDENTITY_FINGERPRINTS["w4-some"],
                             [STAGE_A_FINGERPRINTS[1]] + LADDER_FINGERPRINTS[1])


# ─── The trailing-Saturday fixture (trailing-Saturday spec §7) ────────────────
#
# The other side of the guard above: one request that DOES name the trailing Saturday — seed
# 1's fixture with week 5 added to its Saturdays — frozen on the solver that first staffed it,
# so a later change to that path is measured against it rather than against itself. Every
# solve, in order, Stage A included. Pinless, so it carries no solution hint and
# _identity_fingerprint hashes it exactly as _search_fingerprint would.
#
# Same governance as LADDER_FINGERPRINTS: it moves with Stage A's model or search parameters,
# or the objective, or the ladder's pass sequence. Legitimate re-capture: an ortools pin bump,
# or a deliberate, reviewed objective change, in a PR that changes nothing else. Anything else
# that reddens it is a finding. Machine-independent behind the same precondition: Stage A
# proves OPTIMAL, asserted.
TRAILING_SHAPES = {
    "w4-trailing": lambda: _shaped([2, 4, 5]),
}

# Re-captured 2026-12-26 after the frozen fixture's member names were replaced with
# made-up ones (data cleanup); the solver code did not change. First captured 2026-09-30 on
# the solver that first staffed the trailing Saturday (macOS arm64,
# ortools 9.15.6755), statuses OPTIMAL, INFEASIBLE, INFEASIBLE, OPTIMAL. Setting it to None is
# capture mode, as for IDENTITY_FINGERPRINTS: the test then fails with the literal to paste.
TRAILING_FINGERPRINTS = {
    "w4-trailing": [
        "36266aff6ac5e5a0e9a83f570ac0a52060bb7f281b133761faea7f42e2f9ff82",
        "5eb10f3ebd91c7c6d753b66febcf4c44ce200654fdf50266e388aafee988530c",
        "1f0cdf85543f17b6e7c5162dc0c35b25fc8f46c4e764c40f56586e98c1003421",
        "0234856e8571dc4df7da1926828c6c88cc1a5ac261eb754c1bf885ae1fcdfaa6",
    ],
}


def _run_trailing(name):
    """TRAILING_SHAPES[name](), solved once per process (see _record)."""
    if name not in _SHAPE_RUNS:
        _SHAPE_RUNS[name] = _record(TRAILING_SHAPES[name](), _identity_fingerprint)
    return _SHAPE_RUNS[name]


class TrailingModelIsFrozen(unittest.TestCase):
    """The trailing Saturday's own frozen fixture: its model, search and pass sequence."""

    def test_stage_a_proves_optimal(self):
        for name in TRAILING_SHAPES:
            with self.subTest(shape=name):
                res, solves = _run_trailing(name)
                self.assertTrue(res["ok"], res.get("error"))
                self.assertEqual(set(res["schedule"]["5"]), {"Saturday"})
                self.assertEqual(
                    solves[0][1], "OPTIMAL",
                    "precondition: Stage A must prove OPTIMAL for its bound on the ladder to be "
                    "machine-independent — raise INERTNESS_BUDGET_SECONDS, never drop this. "
                    f"Statuses: {[status for _fp, status, _obj in solves]}")

    def test_trailing_fingerprints(self):
        captured = {name: [fingerprint for fingerprint, _status, _obj in _run_trailing(name)[1]]
                    for name in TRAILING_SHAPES}
        if TRAILING_FINGERPRINTS is None:
            body = "".join(
                f'    "{name}": [\n' + "".join(f'        "{fp}",\n' for fp in fingerprints) + "    ],\n"
                for name, fingerprints in captured.items())
            statuses = {name: [status for _fp, status, _obj in _run_trailing(name)[1]]
                        for name in TRAILING_SHAPES}
            self.fail(f"capture mode — paste as TRAILING_FINGERPRINTS:\nTRAILING_FINGERPRINTS = {{\n"
                      f"{body}}}\nstatuses: {statuses}\n"
                      "Commit it only with test_stage_a_proves_optimal green.")
        self.assertEqual(set(TRAILING_FINGERPRINTS), set(TRAILING_SHAPES),
                         "a shape and its literal must be added together")
        for name, expected in TRAILING_FINGERPRINTS.items():
            with self.subTest(shape=name):
                self.assertEqual(
                    captured[name], expected,
                    "a request naming the trailing Saturday built a different model, search or "
                    "pass sequence — a finding unless this PR is an ortools pin bump or a "
                    "deliberate, reviewed objective change (see the note above TRAILING_SHAPES)")

    def test_the_trailing_shape_is_not_the_seed_1_fixture(self):
        """Not inert by construction: naming week 5 must change Stage A's model."""
        _res, solves = _run_trailing("w4-trailing")
        self.assertNotEqual(solves[0][0], STAGE_A_FINGERPRINTS[1])


if __name__ == "__main__":
    unittest.main()
