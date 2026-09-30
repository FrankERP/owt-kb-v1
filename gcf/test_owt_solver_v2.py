"""
Tests for owt_solver_v2 — graceful degradation, absence-based fairness slack,
and honest diagnostics. Stdlib unittest (no extra deps); run from gcf/:

    python3 -m unittest test_owt_solver_v2 -v

Capacities per service: Sunday = 2 Lead, 3 BGV, 3 Choir; Saturday = 2 Lead, 3 BGV.
Degradation order when short-staffed: Choir seats -> BGV seats -> 2nd Lead seat.
At least one Lead is always required (else a clear hard failure).
"""

import unittest

from owt_solver_v2 import solve_from_dict, ScheduleConfig

# 12-person default-style roster.
ROSTER = ["Frank", "Gali", "Marisela", "Romina", "Luli", "Hans",
          "Jaime", "Mau", "Naye", "Lia", "Lilí", "Pía L"]

# Default DSL rules (mirrors production preloaded set), minus week exclusions
# so tests can add their own availability.
BASE_RULES = [
    "Frank !in Sat.* & !in Sun.BGV & !in Sun.Choir & fairness_exempt",
    "Mau !in Sat.* & !in Sun.BGV & !in Sun.Choir & fairness_exempt",
    "Gali !in Sat.* & !in Sun.Choir & fairness_slack 1 & Sun.BGV <= {weeks-2}",
    "Lilí !with Naye on *.LeadBGV",
    "Hans !with Lilí on *.Lead",
    "Naye !with Hans on *.Lead",
    "Jaime !with Hans on *.BGV",
    "Jaime !with Hans on *.Lead",
    "any_of(Hans,Jaime) on Sun.BGV each_week",
]

SUN_CAP = {"Lead": 2, "BGV": 3, "Choir": 3}
SAT_CAP = {"Lead": 2, "BGV": 3}


def make_config(rules=None, sat_weeks=(2, 4), sunday_leads=None,
                saturday_leads=None, support=None, weeks=4, seed=42, history=None):
    """Default: Sunday leads = everyone but Lilí, Saturday leads = [Lilí] (post-dedup)."""
    sl = sunday_leads if sunday_leads is not None else [p for p in ROSTER if p != "Lilí"]
    satl = saturday_leads if saturday_leads is not None else ["Lilí"]
    sup = support if support is not None else []
    return dict(
        weeks=weeks, weekends_with_saturday=list(sat_weeks),
        sunday_leads=sl, saturday_leads=satl, support=sup,
        dsl_rules=list(rules if rules is not None else BASE_RULES),
        history=list(history or []), seed=seed, solver_max_time_seconds=10,
    )


def out_rules(people, week, pattern="*.*"):
    """`!in week N` availability exclusions for a list of people."""
    return [f"{p} !in week {week} {pattern}" for p in people]


def iter_services(schedule):
    """Yield (week, service_name, roles_dict) for every service in a schedule."""
    for wk, services in schedule.items():
        for svc_name, roles in services.items():
            yield wk, svc_name, roles


class TestFullStaffNoDegradation(unittest.TestCase):
    """When everyone is available, every seat is filled — no gratuitous emptying."""

    def test_full_staff_fills_every_seat(self):
        res = solve_from_dict(make_config())
        self.assertTrue(res.get("ok"), res.get("error"))
        for wk, svc, roles in iter_services(res["schedule"]):
            cap = SUN_CAP if svc == "Sunday" else SAT_CAP
            for role, n in cap.items():
                self.assertEqual(
                    len(roles[role]), n,
                    f"W{wk} {svc} {role} should be full ({n}); got {roles[role]}")


class TestShortStaffSolvesInsteadOfFailing(unittest.TestCase):
    """Tight availability degrades seats rather than killing the whole month."""

    def test_sunday_short_staffed_still_solves(self):
        # 5 people out on week 2 -> can't fill all 8 Sunday seats. Must degrade, not fail.
        rules = BASE_RULES + out_rules(["Romina", "Luli", "Lia", "Pía L", "Naye"], 2)
        res = solve_from_dict(make_config(rules=rules))
        self.assertTrue(res.get("ok"), f"should degrade, not fail: {res.get('error')}")

    def test_saturday_short_staffed_still_solves(self):
        rules = BASE_RULES + out_rules(["Romina", "Luli", "Lia", "Jaime"], 2)
        res = solve_from_dict(make_config(rules=rules))
        self.assertTrue(res.get("ok"), f"should degrade, not fail: {res.get('error')}")


class TestDegradationPriorityOrder(unittest.TestCase):
    """Choir empties before BGV; BGV before the 2nd Lead; >=1 Lead always."""

    def _assert_priority_invariant(self, schedule):
        for wk, svc, roles in iter_services(schedule):
            cap = SUN_CAP if svc == "Sunday" else SAT_CAP
            lead_filled = len(roles["Lead"])
            bgv_filled = len(roles["BGV"])
            choir_cap = cap.get("Choir", 0)
            choir_filled = len(roles.get("Choir", []))

            # Lead never zero.
            self.assertGreaterEqual(
                lead_filled, 1, f"W{wk} {svc}: lead must never be empty")

            # If any BGV seat empty, Choir must be fully empty first.
            if bgv_filled < cap["BGV"] and choir_cap:
                self.assertEqual(
                    choir_filled, 0,
                    f"W{wk} {svc}: BGV degraded while Choir still has {choir_filled}")

            # If a Lead seat empty (lead_filled < 2), BGV and Choir must be fully empty.
            if lead_filled < cap["Lead"]:
                self.assertEqual(
                    bgv_filled, 0,
                    f"W{wk} {svc}: 2nd lead dropped while BGV has {bgv_filled}")
                self.assertEqual(
                    choir_filled, 0,
                    f"W{wk} {svc}: 2nd lead dropped while Choir has {choir_filled}")

    def test_choir_drops_before_bgv(self):
        # Leave ~7 available on week 2 Sunday: forces ~1 empty, must be a Choir seat.
        out = ["Romina", "Luli", "Lia", "Pía L", "Naye"]
        res = solve_from_dict(make_config(rules=BASE_RULES + out_rules(out, 2)))
        self.assertTrue(res.get("ok"), res.get("error"))
        self._assert_priority_invariant(res["schedule"])

    def test_lead_drops_only_after_bgv_and_choir(self):
        # Brutally starve week 2 Saturday so only ~1 lead can serve.
        out = ["Marisela", "Romina", "Luli", "Hans", "Jaime", "Naye", "Lia", "Pía L"]
        res = solve_from_dict(make_config(rules=BASE_RULES + out_rules(out, 2, "Sat.*"),
                                          sat_weeks=(2,)))
        self.assertTrue(res.get("ok"), f"should degrade to 1 lead: {res.get('error')}")
        self._assert_priority_invariant(res["schedule"])


class TestZeroLeadsClearError(unittest.TestCase):
    """If a service genuinely has no available lead, fail with a specific message."""

    def test_zero_leads_reports_week_and_role(self):
        # Make EVERYONE unavailable on week 2 -> no leads possible that Saturday.
        rules = BASE_RULES + out_rules(ROSTER, 2)
        res = solve_from_dict(make_config(rules=rules, sat_weeks=(2,)))
        self.assertFalse(res.get("ok"))
        msg = (res.get("error") or "").lower()
        self.assertIn("lead", msg, f"diagnostic should name the lead bottleneck: {res.get('error')}")
        self.assertIn("2", res.get("error") or "", "diagnostic should name the week")


class TestDedicatedLeadRelaxed(unittest.TestCase):
    """Two dedicated leads, no non-dedicated available -> should NOT be infeasible."""

    def test_both_dedicated_allowed_when_no_alternative(self):
        # Dedicated Saturday leads = Lia, Lilí. Force all other Sat.Lead-eligible
        # people out of Sat.Lead on week 2 -> both seats must be dedicated.
        non_dedicated = ["Marisela", "Romina", "Luli", "Hans", "Jaime", "Naye", "Pía L"]
        rules = BASE_RULES + out_rules(non_dedicated, 2, "Sat.Lead")
        cfg = make_config(rules=rules, sat_weeks=(2,),
                          sunday_leads=[p for p in ROSTER if p not in ("Lia", "Lilí")],
                          saturday_leads=["Lia", "Lilí"], support=[])
        res = solve_from_dict(cfg)
        self.assertTrue(res.get("ok"), f"both-dedicated should be allowed: {res.get('error')}")


class TestForbiddenStillRespected(unittest.TestCase):
    """Degradation must not break hard DSL exclusions."""

    def test_forbidden_person_never_assigned_to_role(self):
        res = solve_from_dict(make_config())
        self.assertTrue(res.get("ok"), res.get("error"))
        for wk, svc, roles in iter_services(res["schedule"]):
            if svc == "Sunday":
                self.assertNotIn("Frank", roles["BGV"], f"W{wk}: Frank forbidden Sun.BGV")
                self.assertNotIn("Frank", roles["Choir"], f"W{wk}: Frank forbidden Sun.Choir")
            if svc == "Saturday":
                self.assertNotIn("Frank", roles["Lead"], f"W{wk}: Frank forbidden Sat.*")
                self.assertNotIn("Mau", roles["Lead"], f"W{wk}: Mau forbidden Sat.*")


class TestAbsenceSlackHelper(unittest.TestCase):
    """Per-person services-unavailable count drives automatic fairness slack."""

    def test_compute_absence_slack_counts_services(self):
        from owt_solver_v2 import compute_absence_slack
        # Lilí out week 3 (*.*); weeks=4 with Saturdays on weeks 2 and 4.
        # Week 3 has only a Sunday service (no Saturday) -> 1 service missed.
        week_exclusions = _parse_week_exclusions(["Lilí !in week 3 *.*"], ROSTER)
        slack = compute_absence_slack(week_exclusions, weeks=4, sat_weeks=[2, 4],
                                      all_people=ROSTER)
        self.assertEqual(slack.get("Lilí", 0), 1)
        # Someone with no exclusions has zero slack.
        self.assertEqual(slack.get("Hans", 0), 0)

    def test_full_weekend_absence_counts_two_services(self):
        from owt_solver_v2 import compute_absence_slack
        # Out on week 2, which HAS a Saturday -> misses both Sunday and Saturday = 2.
        week_exclusions = _parse_week_exclusions(["Hans !in week 2 *.*"], ROSTER)
        slack = compute_absence_slack(week_exclusions, weeks=4, sat_weeks=[2, 4],
                                      all_people=ROSTER)
        self.assertEqual(slack.get("Hans", 0), 2)


def _parse_week_exclusions(rules, roster):
    """Helper: extract the week-exclusion rules the way the solver does."""
    from owt_solver_v2 import parse_dsl_rules
    parsed = parse_dsl_rules(rules, set(roster))
    # parse_dsl_rules returns a tuple; week_exclusions is index 6.
    return parsed[6]


class TestDefaultConfigRegression(unittest.TestCase):
    """The built-in default config must still solve cleanly."""

    def test_default_config_solves(self):
        from owt_solver_v2 import build_default_config, solve_schedule
        result = solve_schedule(build_default_config())
        self.assertEqual(len(result.assignments) > 0, True)


class TestSolverBudgetClamping(unittest.TestCase):
    """Caller-supplied solver budgets are clamped to safe ceilings (DoS guard)."""

    def test_clamp_helper(self):
        from owt_solver_v2 import _clamp
        self.assertEqual(_clamp(5, 1, 30), 5)      # within range unchanged
        self.assertEqual(_clamp(0, 1, 30), 1)      # below floor -> floor
        self.assertEqual(_clamp(-3, 1, 110), 1)    # negative -> floor
        self.assertEqual(_clamp(1000, 1, 8), 8)    # above ceiling -> ceiling

    def test_solve_from_dict_clamps_extreme_budgets(self):
        import owt_solver_v2 as mod
        captured = {}
        orig = mod.solve_schedule

        def spy(config):
            captured["config"] = config
            return orig(config)

        data = make_config()
        data.update({  # hostile values a malicious caller might send
            "solver_max_time_seconds": 999,
            "solver_num_search_workers": 1000,
            "solver_total_budget_seconds": 9999,
        })
        mod.solve_schedule = spy
        try:
            res = solve_from_dict(data)
        finally:
            mod.solve_schedule = orig

        cfg = captured["config"]
        self.assertEqual(cfg.solver_max_time_seconds, 30)      # ceil
        self.assertEqual(cfg.solver_num_search_workers, 8)     # ceil
        self.assertEqual(cfg.solver_total_budget_seconds, 110) # ceil
        self.assertTrue(res.get("ok"))  # still solves fine with clamped budgets


class ObjectiveWeightLadder(unittest.TestCase):
    """
    The lexicographic objective is a product over eight priority tiers. Charging every
    tier the same global `max_spread` made that product exponential in an over-estimate,
    so the objective's upper bound crossed int64: ortools answered MODEL_INVALID on the
    optimising passes and `solve_schedule` fell through to the objective-less ones
    **silently**, losing fairness optimisation with no signal to the caller.

    Two things are guarded here: per-tier maxima (which fix the history-free months
    outright), and graceful, REPORTED degradation for the months they cannot fix.
    """

    SHAPES = [
        (4, [2, 4]),              # 42 slots: make_config's own default shape
        (4, [1, 2, 3, 4]),        # 52 slots: bound was 3.2e19
        (5, [1, 2, 3]),           # 55 slots: reproduced MODEL_INVALID
        (5, [1, 2, 3, 4, 5]),     # 65 slots: reproduced MODEL_INVALID
        (6, [1, 2]),              # 58 slots: reproduced MODEL_INVALID
        (6, [1, 2, 3, 4, 5, 6]),  # 78 slots: worst bound, 1.9e21
    ]

    # One month of history, HAND-WRITTEN for the reason test_degradation_is_reported_
    # not_silent gives: the bound must be a property of the fixture, not of the search.
    # The ladder reads only the MAXIMA of the offsets, so a uniform entry pins it. These
    # are the maxima a real four-week, every-Saturday month produced (seed 42) — six
    # services, Sat.Lead four times, two each of BGV and Choir — and on that shape they
    # bound the ladder at 8.0e18: over CP-SAT's real limit, INT64_MAX // 2 (4.6e18), and
    # under INT64_MAX (9.2e18). A guard at INT64_MAX let exactly this window through,
    # built an integer objective and got MODEL_INVALID back on every optimising pass.
    ONE_MONTH = [{
        "total_counts": {p: 6 for p in ROSTER},
        "role_counts": {p: {"Sun.Lead": 1, "Sat.Lead": 4, "Sun.BGV": 2,
                            "Sat.BGV": 2, "Sun.Choir": 2} for p in ROSTER},
    }]

    @staticmethod
    def _shape(weeks, sats, history):
        cfg = make_config(weeks=weeks, sat_weeks=tuple(sats), history=history)
        cfg["solver_max_time_seconds"] = 3      # the guards are about the model,
        cfg["solver_total_budget_seconds"] = 20  # not about search quality
        return cfg

    def test_no_optimising_pass_is_rejected_by_ortools(self):
        """The original regression: MODEL_INVALID must never be reached."""
        from ortools.sat.python import cp_model

        seen = []
        original = cp_model.CpSolver.Solve

        def record(solver_self, model):
            status = original(solver_self, model)
            seen.append(solver_self.StatusName(status))
            return status

        # Every history-free shape, plus one history-bearing shape whose ladder sits
        # between INT64_MAX // 2 and INT64_MAX — see ONE_MONTH.
        cases = [(weeks, sats, []) for weeks, sats in self.SHAPES]
        cases.append((4, [1, 2, 3, 4], self.ONE_MONTH))

        cp_model.CpSolver.Solve = record
        try:
            for weeks, sats, history in cases:
                with self.subTest(weeks=weeks, saturdays=len(sats), history=len(history)):
                    seen.clear()
                    res = solve_from_dict(self._shape(weeks, sats, history))
                    self.assertTrue(res.get("ok"), res.get("error"))
                    self.assertNotIn(
                        "MODEL_INVALID", seen,
                        f"{weeks}wk/{len(sats)}sat, {len(history)} history: "
                        f"ortools rejected the objective")

        finally:
            cp_model.CpSolver.Solve = original

    def test_the_guard_is_cpsat_ceiling_not_int64(self):
        """
        ONE_MONTH's ladder sits between INT64_MAX // 2 and INT64_MAX, and the guard in
        compute_priority_weights must catch it ITSELF. The validator check in
        create_model_and_solve would catch it too, so the test above cannot tell a guard
        at INT64_MAX from one at CP-SAT's real ceiling — this one can. The validator is
        the backstop for the reachable-vs-domain sliver, not the gate.
        """
        import owt_solver_v2 as mod
        from owt_solver_v2 import ObjectiveTooLarge

        outcomes = []
        original = mod.compute_priority_weights

        def record(*args):
            try:
                weights = original(*args)
            except ObjectiveTooLarge:
                outcomes.append("raised")
                raise
            outcomes.append("fitted")
            return weights

        mod.compute_priority_weights = record
        try:
            res = solve_from_dict(self._shape(4, [1, 2, 3, 4], self.ONE_MONTH))
        finally:
            mod.compute_priority_weights = original

        self.assertTrue(res.get("ok"), res.get("error"))
        self.assertTrue(outcomes, "no optimising pass ran; the guard saw nothing")
        self.assertEqual(set(outcomes), {"raised"})
        self.assertTrue(res["objective_skipped"])

    def test_history_bearing_months_still_return_a_schedule(self):
        """
        Production always sends history — `historyForRequest` ships the last three
        months and `build_history_offsets` weights them [10, 6, 3], so `overall_limit`
        and every `ov_r_limit` grow with it. Two entries is enough to push the ladder
        past int64 on an ordinary month.

        The month must still come back. An earlier draft of this fix raised instead,
        which turned "a lopsided month" into "no month at all" — strictly worse for the
        admin than the bug being fixed, and reachable in the steady state the fairness
        feature exists to create.
        """
        for weeks, sats in self.SHAPES[:4]:
            with self.subTest(weeks=weeks, saturdays=len(sats)):
                history = []
                for month in range(3):
                    res = solve_from_dict(self._shape(weeks, sats, history))
                    self.assertTrue(
                        res.get("ok"),
                        f"{weeks}wk/{len(sats)}sat failed with {len(history)} "
                        f"history entries: {res.get('error')}")
                    history.append({"total_counts": res["total_counts"],
                                    "role_counts": res["role_counts"]})

    def test_degradation_is_reported_not_silent(self):
        """
        `objective_skipped` is the whole point: a fairness-free month is legal, but it
        must say so. Assert both directions on the same shape.

        The history here is HAND-WRITTEN and sized well past the ceiling, deliberately.
        An earlier version chained the solver's own output forward, which put the
        objective bound 4% over int64 — so whether the assertion held depended on which
        person happened to take which seat two months earlier. One Sat.BGV seat moves
        that cap by up to 10, several times the flip threshold. In a blocking CI gate
        that is a red check on an unrelated PR, and the pressure then is to disable the
        gate rather than debug it. The bound must be a property of the fixture, not of
        the search.
        """
        clean = solve_from_dict(self._shape(4, [2, 4], []))
        self.assertTrue(clean.get("ok"), clean.get("error"))
        self.assertFalse(
            clean["objective_skipped"],
            "a history-free month is exactly what per-tier maxima fix; if this is "
            "True the ladder is no longer fitting where it should")

        # Every member maxed out for three months running — far past any real roster,
        # and far past the ceiling, so the flip cannot depend on the search.
        heavy = [{
            "total_counts": {p: 40 for p in ROSTER},
            "role_counts": {p: {r: 8 for r in
                                ["Sun.Lead", "Sat.Lead", "Sun.BGV", "Sat.BGV", "Sun.Choir"]}
                            for p in ROSTER},
        } for _ in range(3)]

        loaded = solve_from_dict(self._shape(4, [2, 4], heavy))
        self.assertTrue(loaded.get("ok"), loaded.get("error"))
        self.assertTrue(
            loaded["objective_skipped"],
            "history this large cannot fit the ladder; the flag must report it")

    def test_per_tier_maxima_keep_the_ladder_lexicographic(self):
        """
        The ladder's point is that each tier outranks everything below it. Shrinking the
        caps must not break that — assert the invariant directly, against the caps the
        solver actually computes for a real month rather than hand-written ones.
        """
        from owt_solver_v2 import compute_priority_weights, PRIORITY_ORDER

        maxima = {"Sun.Choir": 12, "Sat.BGV": 12, "Sun.BGV": 12, "global": 52,
                  "sun_lead_rotation": 72, "sun_lead_weekly_rotation": 72,
                  "Sat.Lead": 8, "Sun.Lead": 8}
        max_consec, max_rand = 180, 2263
        w = compute_priority_weights(52, max_consec, max_rand, maxima)

        below = max_consec * w["consecutive"] + max_rand
        for name in PRIORITY_ORDER:
            self.assertGreater(
                w[name], below, f"{name} does not outrank the tiers below it")
            below += maxima[name] * w[name]
        self.assertLess(below, 2 ** 63 - 1)

    def test_tier_maxima_cover_every_tier(self):
        """
        A tier missing from `tier_maxima` is a programming error that would silently
        break the ordering above it — `max_spread` is not a valid bound for the
        rotation tiers (measured 52 against a real 72). Capture the map the solver
        ACTUALLY builds during a real solve, rather than comparing two literals: a
        literal comparison passes while every month in production fails.
        """
        import owt_solver_v2 as mod
        from owt_solver_v2 import PRIORITY_ORDER

        captured = []
        original = mod.compute_priority_weights

        def record(max_spread, max_consec, max_rand, tier_maxima=None):
            captured.append(tier_maxima)
            return original(max_spread, max_consec, max_rand, tier_maxima)

        mod.compute_priority_weights = record
        try:
            solve_from_dict(self._shape(4, [2, 4], []))
        finally:
            mod.compute_priority_weights = original

        self.assertTrue(captured, "no optimising pass ran; the guard saw nothing")
        for supplied in captured:
            self.assertIsNotNone(supplied)
            self.assertEqual(set(supplied), set(PRIORITY_ORDER))

    def test_a_partial_tier_map_degrades_rather_than_failing_the_month(self):
        """
        The failure class this whole change removed: a programming error must not turn
        into "no month at all". A partial map raises ObjectiveTooLarge, which
        create_model_and_solve catches like an overflow.
        """
        import owt_solver_v2 as mod

        original = mod.compute_priority_weights

        def drop_a_tier(max_spread, max_consec, max_rand, tier_maxima=None):
            if tier_maxima:
                tier_maxima = {k: v for k, v in tier_maxima.items() if k != "Sun.Choir"}
            return original(max_spread, max_consec, max_rand, tier_maxima)

        mod.compute_priority_weights = drop_a_tier
        try:
            res = solve_from_dict(self._shape(4, [2, 4], []))
        finally:
            mod.compute_priority_weights = original

        self.assertTrue(res.get("ok"), res.get("error"))
        self.assertTrue(res["objective_skipped"])

    def test_objective_skipped_covers_every_objective_less_return(self):
        """
        The flag means "no lexicographic objective ran", not "the int64 ladder
        overflowed". Stage A and the ladder's optimize=False passes build no objective
        either, and solve_schedule can return from any of them — a flag scoped to the
        overflow would say "the objective ran" for months where it did not.
        """
        from owt_solver_v2 import create_model_and_solve

        seen = []
        import owt_solver_v2 as mod
        original = create_model_and_solve

        def record(**kwargs):
            result = original(**kwargs)
            if result is not None:
                seen.append((kwargs.get("empty_objective_only", False),
                             kwargs.get("optimize", False),
                             result.objective_skipped))
            return result

        mod.create_model_and_solve = record
        try:
            solve_from_dict(self._shape(4, [2, 4], []))
        finally:
            mod.create_model_and_solve = original

        self.assertTrue(seen)
        for empty_only, optimize, skipped in seen:
            expected_objective = optimize and not empty_only
            if not expected_objective:
                self.assertTrue(
                    skipped,
                    "a pass that builds no objective must report objective_skipped")

    def test_an_optimize_false_return_reports_objective_skipped(self):
        """
        The other half of the flag. On a clean month the ladder returns from an
        optimising pass, so the test above only ever sees Stage A as an objective-less
        return — it passes whether or not an optimize=False pass reports anything.
        Force the case it cannot reach: every optimising pass comes back empty-handed,
        which is what a timeout looks like to the ladder, so the month lands on an
        optimize=False sibling. That pass builds no objective and the RESPONSE must say
        so, not just the SolveResult.
        """
        import owt_solver_v2 as mod

        original = mod.create_model_and_solve
        returned = []

        def optimising_passes_time_out(**kwargs):
            if kwargs.get("optimize", True) and not kwargs.get("empty_objective_only"):
                return None
            result = original(**kwargs)
            if result is not None:
                returned.append("stage_a" if kwargs.get("empty_objective_only") else "ladder")
            return result

        mod.create_model_and_solve = optimising_passes_time_out
        try:
            res = solve_from_dict(self._shape(4, [2, 4], []))
        finally:
            mod.create_model_and_solve = original

        self.assertTrue(res.get("ok"), res.get("error"))
        self.assertEqual(
            returned[-1], "ladder",
            "the month fell back to Stage A, so this never reached an optimize=False return")
        self.assertTrue(
            res["objective_skipped"],
            "an optimize=False pass builds no objective; the response must report it")

    def test_an_objective_less_tier_is_not_proved_infeasible_twice(self):
        """
        Once the objective is skipped, a tier's optimize=True pass admits exactly the
        assignments its optimize=False sibling does and minimises nothing — it is the
        same problem. When it PROVES the tier infeasible the sibling can only prove it
        again, spending a pass of the 40 s budget on a month that is already degraded.

        Only a proof is final. A pass that ran out of time (UNKNOWN) still hands over:
        the sibling searches differently and may find what this one missed.

        Observed independently of the code under test — the model's own objective and
        the status ortools returned — rather than through the ladder's bookkeeping.
        """
        import owt_solver_v2 as mod
        from ortools.sat.python import cp_model

        heavy = [{
            "total_counts": {p: 40 for p in ROSTER},
            "role_counts": {p: {r: 8 for r in
                                ["Sun.Lead", "Sat.Lead", "Sun.BGV", "Sat.BGV", "Sun.Choir"]}
                            for p in ROSTER},
        } for _ in range(3)]

        solves = []
        passes = []
        original_solve = cp_model.CpSolver.Solve
        original_pass = mod.create_model_and_solve

        def record_solve(solver_self, model):
            status = original_solve(solver_self, model)
            solves.append((model.HasObjective(), status))
            return status

        def record_pass(**kwargs):
            result = original_pass(**kwargs)
            if not kwargs.get("empty_objective_only"):
                had_objective, status = solves[-1]
                tier = (kwargs["sun_lead_limit"], kwargs["sun_bgv_limit"],
                        kwargs["fairness_limit"])
                passes.append((tier, kwargs["optimize"], had_objective, status))
            return result

        cp_model.CpSolver.Solve = record_solve
        mod.create_model_and_solve = record_pass
        try:
            res = solve_from_dict(self._shape(4, [2, 4], heavy))
        finally:
            cp_model.CpSolver.Solve = original_solve
            mod.create_model_and_solve = original_pass

        proved = [tier for tier, optimize, had_objective, status in passes
                  if optimize and not had_objective and status == cp_model.INFEASIBLE]
        self.assertTrue(
            proved, f"no objective-less pass proved a tier infeasible; saw {passes}")
        for tier in proved:
            siblings = [p for p in passes if p[0] == tier and not p[1]]
            self.assertEqual(siblings, [], f"tier {tier} was proved infeasible twice")

        # Nothing the caller reads moves: the month lands on the same tier it did
        # when the sibling still ran, and still says the objective was skipped.
        self.assertTrue(res.get("ok"), res.get("error"))
        self.assertTrue(res["objective_skipped"])
        self.assertTrue(res["fairness_relaxed"])
        self.assertFalse(res["sun_lead_fairness_relaxed"])
        self.assertFalse(res["sun_bgv_fairness_relaxed"])

    def test_a_timed_out_objective_less_pass_still_hands_over(self):
        """
        The other side of that skip: only a PROOF is final. An objective-less pass that
        ran out of time proved nothing, and its sibling searches differently (AUTOMATIC
        rather than RANDOMIZED), so the ladder must still run it — skipping there could
        change the month. Simulated, because a real timeout depends on the machine.
        """
        import owt_solver_v2 as mod
        from ortools.sat.python import cp_model

        original = mod.create_model_and_solve
        ladder = []

        def objective_less_timeout(**kwargs):
            if kwargs.get("empty_objective_only"):
                return original(**kwargs)
            ladder.append(kwargs["optimize"])
            if kwargs["optimize"]:
                kwargs["pass_info"].update(objective_skipped=True, status=cp_model.UNKNOWN)
                return None
            return original(**kwargs)

        mod.create_model_and_solve = objective_less_timeout
        try:
            res = solve_from_dict(self._shape(4, [2, 4], []))
        finally:
            mod.create_model_and_solve = original

        self.assertTrue(res.get("ok"), res.get("error"))
        self.assertEqual(
            ladder[:2], [True, False],
            "a tier whose objective-less pass timed out must still run its sibling")

    def test_cpsat_validator_has_the_last_word(self):
        """
        compute_priority_weights bounds each tier by what it can REACH. CP-SAT validates
        the flattened objective against each variable's declared DOMAIN, and it reads
        the two Sun.Lead rotation tiers per person — measured 0.5-10% above the ladder's
        own figure. A month in that sliver passes the arithmetic guard and is still
        MODEL_INVALID, which the ladder reads as an infeasible tier.

        Put a model there on purpose: scale the weights until the top tier alone is
        past INT64_MAX // 2, behind the arithmetic guard's back. The pass must drop the
        objective and report it, never hand ortools a model it rejects.
        """
        import owt_solver_v2 as mod
        from ortools.sat.python import cp_model

        original_weights = mod.compute_priority_weights

        def past_the_guard(max_spread, max_consec, max_rand, tier_maxima=None):
            w = original_weights(max_spread, max_consec, max_rand, tier_maxima)
            top = w["Sun.Lead"] * tier_maxima["Sun.Lead"]
            scale = (2 ** 63 - 1) // 2 // top + 1
            return {k: v * scale for k, v in w.items()}

        seen = []
        original_solve = cp_model.CpSolver.Solve

        def record(solver_self, model):
            status = original_solve(solver_self, model)
            seen.append(solver_self.StatusName(status))
            return status

        mod.compute_priority_weights = past_the_guard
        cp_model.CpSolver.Solve = record
        try:
            res = solve_from_dict(self._shape(4, [2, 4], []))
        finally:
            mod.compute_priority_weights = original_weights
            cp_model.CpSolver.Solve = original_solve

        self.assertTrue(res.get("ok"), res.get("error"))
        self.assertNotIn("MODEL_INVALID", seen)
        self.assertTrue(res["objective_skipped"])

    def test_an_absurd_ladder_raises_its_own_exception(self):
        """
        `ObjectiveTooLarge` is deliberately not a ValueError: `solve_from_dict` turns
        those into `ok: false`, and a month the solver can still fill must never come
        back as no month at all.
        """
        from owt_solver_v2 import compute_priority_weights, ObjectiveTooLarge

        with self.assertRaises(ObjectiveTooLarge):
            compute_priority_weights(10 ** 6, 10 ** 6, 10 ** 6)
        self.assertNotIsInstance(ObjectiveTooLarge("x"), ValueError)


class SunBgvLadderReachesThree(unittest.TestCase):
    """
    A five-Sunday month whose rules force a Sun.BGV spread of 3 must still return
    from Stage B, not Stage A.

    `any_of(Hans,Jaime) on Sun.BGV each_week` plus `Jaime !with Hans on *.BGV`
    puts exactly one of the two on BGV every week, so over five Sundays one of
    them carries at least 3. With more BGV-eligible people than BGV seats someone
    carries 0, so no pass with `sun_bgv_limit <= 2` is feasible. While the ladder
    stopped at 2, every Stage B pass was infeasible and the month came back from
    Stage A: max-fill only, no fairness band at all (one of the pair could take
    all five), all three `*_relaxed` flags up and `objective_skipped`. Measured
    on production's real November 2026 request the same way (7/7 runs).
    """

    LEADS = ["Anel", "Beto", "Caro", "Dani", "Eli"]
    SUPPORT = ["Hans", "Jaime"] + [f"S{i:02d}" for i in range(1, 15)]

    def _config(self, seed):
        return dict(
            weeks=5, weekends_with_saturday=[],
            sunday_leads=self.LEADS, saturday_leads=[], support=self.SUPPORT,
            dsl_rules=[f"{p} !in Sun.BGV & !in Sun.Choir" for p in self.LEADS] + [
                "Jaime !with Hans on *.BGV",
                "any_of(Hans,Jaime) on Sun.BGV each_week",
            ],
            history=[], seed=seed, solver_max_time_seconds=10,
        )

    def test_returns_from_stage_b_with_the_bgv_band_at_three(self):
        for seed in (1, 2, 42):
            with self.subTest(seed=seed):
                res = solve_from_dict(self._config(seed))
                self.assertTrue(res["ok"], res.get("error"))
                # Stage A reports every limit as relaxed; Stage B holds Sun.Lead at 1.
                self.assertFalse(res["sun_lead_fairness_relaxed"])
                self.assertTrue(res["sun_bgv_fairness_relaxed"])
                self.assertFalse(res["objective_skipped"])
                bgv = {p: 0 for p in self.SUPPORT}
                for services in res["schedule"].values():
                    for p in services["Sunday"]["BGV"]:
                        bgv[p] += 1
                self.assertEqual(bgv["Hans"] + bgv["Jaime"], 5)
                self.assertLessEqual(max(bgv.values()) - min(bgv.values()), 3)

    def test_a_four_week_month_trades_bgv_balance_for_lead_balance(self):
        """
        Level 3 is not a five-Sunday special case. This four-week month (the default
        rules, absences found by the review's randomized search) used to return at
        Sun.Lead 2 / Sun.BGV 2 — several people leading twice — because Sun.BGV 1-2 was
        infeasible at Sun.Lead 1. It now returns at Sun.Lead 1 / Sun.BGV 3: the
        ladder's own priority, Sun.Lead fairness first. Pinned so the trade stays a
        decision, not a surprise.
        """
        rules = list(BASE_RULES) + (
            out_rules(["Hans"], 1) + out_rules(["Hans"], 2) + out_rules(["Hans"], 4) + out_rules(["Naye"], 4))
        for seed in (1, 2, 3):
            with self.subTest(seed=seed):
                cfg = make_config(rules=rules, sat_weeks=(1, 3, 4), weeks=4, seed=seed)
                cfg["solver_max_time_seconds"] = 1  # the first solution arrives in ~0.25 s
                res = solve_from_dict(cfg)
                self.assertTrue(res["ok"], res.get("error"))
                self.assertFalse(res["sun_lead_fairness_relaxed"])
                self.assertTrue(res["sun_bgv_fairness_relaxed"])
                leads = {}
                for services in res["schedule"].values():
                    for p in services["Sunday"]["Lead"]:
                        leads[p] = leads.get(p, 0) + 1
                self.assertLessEqual(max(leads.values()), 1)


class ExactCountLeavesTheBand(unittest.TestCase):
    """
    A person whose Sun.Lead count is fixed by an exact rule leaves the Sun.Lead
    band. With 11 Sunday leads for 8 seats someone sits at 0, so a fixed 2 kept
    inside the band forced a spread of 2 and let ANYONE lead twice while others
    led none — production's October 2026 (Mau `>= 2`, several leads on 2 Sundays).
    A `>=` floor stays in the band: leaving it would lift its ceiling.
    """

    def _leads(self, res):
        leads = {}
        for services in res["schedule"].values():
            for p in services["Sunday"]["Lead"]:
                leads[p] = leads.get(p, 0) + 1
        return leads

    def _config(self, cap, seed):
        rules = [r.replace("fairness_exempt", f"Sun.Lead {cap} 2 & fairness_exempt") if r.startswith("Mau ") else r
                 for r in BASE_RULES]
        cfg = make_config(rules=rules, seed=seed)
        cfg["solver_max_time_seconds"] = 2
        return cfg

    def test_an_exact_count_holds_everyone_else_at_one(self):
        for seed in (1, 2, 3):
            with self.subTest(seed=seed):
                res = solve_from_dict(self._config("==", seed))
                self.assertTrue(res["ok"], res.get("error"))
                self.assertFalse(res["sun_lead_fairness_relaxed"])
                leads = self._leads(res)
                self.assertEqual(leads.get("Mau"), 2)
                self.assertLessEqual(max(n for p, n in leads.items() if p != "Mau"), 1)

    def test_which_rules_fix_a_single_role(self):
        from collections import defaultdict
        from owt_solver_v2 import DslCountRule, exact_count_roles

        pools = {"Sun.Lead": {"A", "B"}, "Sat.Lead": {"B"}, "Sun.BGV": {"A", "B"},
                 "Sat.BGV": set(), "Sun.Choir": {"A", "B"}}
        forbidden = defaultdict(set, {"A": {"Sun.BGV", "Sun.Choir"}})

        def rule(person, roles, op="=="):
            return DslCountRule(person=person, role_types=set(roles), operator=op, value=2, source="t")

        cases = [
            ("single role", rule("A", ["Sun.Lead"]), {"Sun.Lead": {"A"}}),
            # A holds no BGV/Choir and no Saturday, so `Sun.*` / `*.Lead` pin Sun.Lead alone.
            ("pattern, one held role", rule("A", ["Sun.Lead", "Sun.BGV", "Sun.Choir"]), {"Sun.Lead": {"A"}}),
            ("*.Lead, Sunday-only", rule("A", ["Sun.Lead", "Sat.Lead"]), {"Sun.Lead": {"A"}}),
            # B can lead both days: the rule fixes only the SUM, so B stays in both bands.
            ("*.Lead, both days", rule("B", ["Sun.Lead", "Sat.Lead"]), {}),
            ("a floor", rule("A", ["Sun.Lead"], ">="), {}),
            ("a ceiling", rule("A", ["Sun.Lead"], "<="), {}),
        ]
        for name, r, expected in cases:
            with self.subTest(name):
                got = {k: v for k, v in exact_count_roles([r], pools, forbidden).items() if v}
                self.assertEqual(got, expected)

    def test_an_exact_bgv_count_leaves_the_bgv_band(self):
        """
        The Sun.BGV half. A support member fixed at 4 BGVs over five Sundays, with more
        BGV-eligible people than seats (someone at 0): inside the band that is a spread
        of 4, past the ladder's last level, so the month fell to Stage A. Outside it,
        everyone else holds at 1. A `>=` floor stays in and still falls.
        """
        leads = ["Anel", "Beto", "Caro", "Dani", "Eli"]
        support = [f"S{i:02d}" for i in range(1, 17)]

        def solve(op, seed):
            return solve_from_dict(dict(
                weeks=5, weekends_with_saturday=[], sunday_leads=leads, saturday_leads=[], support=support,
                dsl_rules=[f"{p} !in Sun.BGV & !in Sun.Choir" for p in leads]
                + [f"S01 Sun.BGV {op} 4 & fairness_exempt"],
                history=[], seed=seed, solver_max_time_seconds=2))

        for seed in (1, 2):
            with self.subTest(seed=seed):
                res = solve("==", seed)
                self.assertTrue(res["ok"], res.get("error"))
                self.assertFalse(res["sun_bgv_fairness_relaxed"])
                bgv = {}
                for services in res["schedule"].values():
                    for p in services["Sunday"]["BGV"]:
                        bgv[p] = bgv.get(p, 0) + 1
                self.assertEqual(bgv.get("S01"), 4)
                self.assertLessEqual(max(n for p, n in bgv.items() if p != "S01"), 1)
                floor = solve(">=", seed)
                self.assertTrue(floor["sun_bgv_fairness_relaxed"])

    def test_a_floor_stays_in_the_band(self):
        for seed in (1, 2, 3):
            with self.subTest(seed=seed):
                res = solve_from_dict(self._config(">=", seed))
                self.assertTrue(res["ok"], res.get("error"))
                # The floor's 2 sits inside the band, so the band must widen to 2.
                self.assertTrue(res["sun_lead_fairness_relaxed"])
                self.assertGreaterEqual(self._leads(res).get("Mau"), 2)


def _pin(person, role, week):
    return {"person": person, "role": role, "week": week}


class TrailingSaturday(unittest.TestCase):
    """
    The trailing Saturday (docs/superpowers/specs/2026-09-29-solver-trailing-saturday-design.md):
    `weekends_with_saturday` may name `weeks + 1`, the month-end Saturday whose Sunday falls in
    the next month. It is a week with a Saturday service and NO Sunday one, and every per-week
    mechanism runs over it (D3). A four-Sunday month throughout, so week 5 is the trailing one.

    Fictitious names on a small roster: four Sunday leads and one dedicated Saturday lead, so
    pinning every possible Saturday lead elsewhere takes five pins, not twelve.
    """

    LEADS = ["Anel", "Beto", "Caro", "Dani"]
    DEDICATED = ["Tere"]
    SUPPORT = ["Eli", "Feli", "Gil", "Ines", "Joel", "Kari", "Luis"]
    EVERYONE = LEADS + DEDICATED + SUPPORT
    HINT = ("The Saturday after the last Sunday (week 5) is part of this request; "
            "if it cannot be staffed, deselect it and fill it by hand.")
    _cache = {}

    def config(self, sat_weeks=(5,), rules=(), pinned=None, seed=42):
        data = dict(
            weeks=4, weekends_with_saturday=list(sat_weeks),
            sunday_leads=list(self.LEADS), saturday_leads=list(self.DEDICATED),
            support=list(self.SUPPORT), dsl_rules=list(rules), history=[], seed=seed,
            # The model is small; these are about its shape, not about search quality.
            solver_max_time_seconds=3, solver_total_budget_seconds=20,
        )
        if pinned is not None:
            data["pinned"] = pinned
        return data

    def week5(self, res):
        sat = res["schedule"]["5"]["Saturday"]
        return sat["Lead"] + sat["BGV"]

    def only_anel_and_eli_on_the_31st(self):
        """Everyone but one lead and one support member is away on week 5 (solved once)."""
        if "anel_eli" not in self._cache:
            away = [f"{p} !in week 5 *.*" for p in self.EVERYONE if p not in ("Anel", "Eli")]
            self._cache["anel_eli"] = solve_from_dict(self.config(rules=away))
        return self._cache["anel_eli"]

    # 1
    def test_the_trailing_saturday_is_a_week_with_no_sunday(self):
        for sats in ((5,), (2, 4, 5)):
            with self.subTest(saturdays=sats):
                res = solve_from_dict(self.config(sat_weeks=sats))
                self.assertTrue(res["ok"], res.get("error"))
                schedule = res["schedule"]
                self.assertEqual(set(schedule), {"1", "2", "3", "4", "5"})
                self.assertEqual(set(schedule["5"]), {"Saturday"}, "a phantom Sunday in week 5")
                self.assertEqual(len(schedule["5"]["Saturday"]["Lead"]), 2)
                self.assertEqual(len(schedule["5"]["Saturday"]["BGV"]), 3)
                for week in range(1, 5):
                    expected = {"Sunday", "Saturday"} if week in sats else {"Sunday"}
                    self.assertEqual(set(schedule[str(week)]), expected, f"week {week}")

    # 2
    def test_only_the_week_after_the_last_sunday_is_legal(self):
        res = solve_from_dict(self.config(sat_weeks=(6,)))
        self.assertFalse(res["ok"])
        self.assertIn("1..5", res["error"])
        self.assertIn("4 Sundays", res["error"])
        self.assertNotIn("5 weeks", res["error"])
        # A pin's range message counts Sundays too, named or not.
        for sats, week in (((5,), 6), ((2, 4), 5)):
            with self.subTest(saturdays=sats, week=week):
                err = solve_from_dict(self.config(
                    sat_weeks=sats, pinned=[_pin("Tere", "Sat.Lead", week)]))["error"]
                self.assertIn(f"week {week}", err)
                self.assertIn("4 Sundays", err)
                self.assertNotIn("5 weeks", err)

    # 3
    def test_a_week_5_exclusion_needs_the_trailing_saturday(self):
        refused = solve_from_dict(self.config(sat_weeks=(2, 4), rules=["Tere !in week 5 *.*"]))
        self.assertFalse(refused["ok"])
        self.assertIn("week 5", refused["error"])
        self.assertIn("4 Sundays", refused["error"])
        self.assertNotIn("5 weeks", refused["error"])
        # Named, it binds the 31st: every Saturday lead but Anel is away, so Anel leads alone
        # (support members are not Saturday leads) and Tere, the anchor, is not there.
        away = [f"{p} !in week 5 *.*" for p in ("Beto", "Caro", "Dani", "Tere")]
        res = solve_from_dict(self.config(rules=away))
        self.assertTrue(res["ok"], res.get("error"))
        self.assertEqual(res["schedule"]["5"]["Saturday"]["Lead"], ["Anel"])
        self.assertNotIn("Tere", self.week5(res))

    # 4
    def test_a_week_5_pin_must_be_a_saturday_role(self):
        refused = solve_from_dict(self.config(pinned=[_pin("Anel", "Sun.Lead", 5)]))
        self.assertFalse(refused["ok"])
        self.assertIn("no Sunday service", refused["error"])
        res = solve_from_dict(self.config(pinned=[_pin("Eli", "Sat.Lead", 5)]))
        self.assertTrue(res["ok"], res.get("error"))
        self.assertEqual(res["pinned_honored"], 1)
        self.assertIn("Eli", res["schedule"]["5"]["Saturday"]["Lead"])
        self.assertEqual(res["pin_violations"], [])

    # 5
    def test_a_saturday_minimum_is_met_by_the_trailing_saturday_alone(self):
        rules = ["Eli Sat.* == 1", "Feli Sat.* == 1"]
        res = solve_from_dict(self.config(sat_weeks=(5,), rules=rules))
        self.assertTrue(res["ok"], res.get("error"))
        for person in ("Eli", "Feli"):
            self.assertIn(person, self.week5(res))
            counts = res["role_counts"][person]
            self.assertEqual(counts["Sat.Lead"] + counts["Sat.BGV"], 1)
        # Control: with no Saturday at all the same minimums cannot be met.
        self.assertFalse(solve_from_dict(self.config(sat_weeks=(), rules=rules))["ok"])

    # 6
    def test_a_pair_rule_binds_the_trailing_saturday(self):
        rule = "Eli !with Feli on *.*"
        # Week 5 is the only Saturday: both minimums put the pair on it together.
        both = ["Eli Sat.* == 1", "Feli Sat.* == 1", rule]
        self.assertFalse(solve_from_dict(self.config(rules=both))["ok"])
        res = solve_from_dict(self.config(
            rules=[rule], pinned=[_pin("Eli", "Sat.BGV", 5), _pin("Feli", "Sat.BGV", 5)]))
        self.assertTrue(res["ok"], res.get("error"))
        self.assertEqual(res["pin_violations"], [f"W5 Sat: {rule}"])

    # 7
    def test_a_presence_rule_binds_the_trailing_saturday(self):
        rule = "any_of(Eli,Feli) on Sat.BGV each_week"
        for seed in (1, 2):
            with self.subTest(seed=seed):
                res = solve_from_dict(self.config(rules=[rule], seed=seed))
                self.assertTrue(res["ok"], res.get("error"))
                self.assertTrue({"Eli", "Feli"} & set(res["schedule"]["5"]["Saturday"]["BGV"]))
        # Three others pinned into the row leave the pair no Saturday BGV seat on the 31st.
        res = solve_from_dict(self.config(
            rules=[rule], pinned=[_pin(p, "Sat.BGV", 5) for p in ("Gil", "Ines", "Joel")]))
        self.assertTrue(res["ok"], res.get("error"))
        self.assertEqual(res["pin_violations"], [f"W5: {rule}"])

    # 8
    def test_a_consecutive_rule_binds_weeks_4_and_5(self):
        rule = "Anel !consecutive on *.Lead"
        # Anel is away weeks 1-3 and must lead once on each day: week 4's Sunday, week 5's Saturday.
        forced = [f"Anel !in week {w} *.*" for w in (1, 2, 3)] + [
            "Anel Sun.Lead == 1", "Anel Sat.Lead == 1"]
        res = solve_from_dict(self.config(rules=forced))
        self.assertTrue(res["ok"], res.get("error"))
        self.assertIn("Anel", res["schedule"]["4"]["Sunday"]["Lead"])
        self.assertIn("Anel", res["schedule"]["5"]["Saturday"]["Lead"])
        self.assertFalse(solve_from_dict(self.config(rules=forced + [rule]))["ok"])
        res = solve_from_dict(self.config(
            rules=[rule], pinned=[_pin("Anel", "Sun.Lead", 4), _pin("Anel", "Sat.Lead", 5)]))
        self.assertTrue(res["ok"], res.get("error"))
        self.assertEqual(res["pinned_honored"], 2)
        self.assertEqual(res["pin_violations"], [f"W4-5 Anel: {rule}"])

    # 9
    def test_one_seat_per_person_on_the_trailing_saturday(self):
        # Two people for five seats: without the limit Stage A would fill all five with them.
        res = self.only_anel_and_eli_on_the_31st()
        self.assertTrue(res["ok"], res.get("error"))
        self.assertEqual(sorted(self.week5(res)), ["Anel", "Eli"])

    # 10
    def test_the_dedicated_saturday_lead_anchors_the_trailing_saturday(self):
        for seed in (1, 2):
            with self.subTest(seed=seed):
                res = solve_from_dict(self.config(sat_weeks=(2, 4, 5), seed=seed))
                self.assertTrue(res["ok"], res.get("error"))
                for week in ("2", "4", "5"):
                    self.assertIn("Tere", res["schedule"][week]["Saturday"]["Lead"], week)

    # 11
    def test_a_full_week_5_absence_earns_one_service_of_slack(self):
        from owt_solver_v2 import compute_absence_slack
        exclusions = _parse_week_exclusions(
            ["Eli !in week 5 *.*", "Feli !in week 4 *.*"], self.EVERYONE)
        slack = compute_absence_slack(exclusions, weeks=4, sat_weeks=[2, 4, 5],
                                      all_people=self.EVERYONE)
        self.assertEqual(slack["Eli"], 1, "the 31st has no Sunday to miss")
        self.assertEqual(slack["Feli"], 2, "control: an in-month weekend is two services")

    # 12
    def test_under_pins_the_trailing_saturday_reports_its_builtin_markers(self):
        # Every possible Saturday lead pinned into the 31st's BGV row: nobody is left to lead.
        leads_in_bgv = [_pin(p, "Sat.BGV", 5) for p in self.LEADS + self.DEDICATED]
        res = solve_from_dict(self.config(pinned=leads_in_bgv))
        self.assertTrue(res["ok"], res.get("error"))
        self.assertEqual(res["pinned_honored"], 5)
        self.assertCountEqual(res["pin_violations"],
                              ["builtin:mandatory_lead:W5:Sat", "builtin:sat_anchor:W5"])
        # Only the dedicated lead moved: the anchor gives, the mandatory lead does not.
        res = solve_from_dict(self.config(pinned=[_pin("Tere", "Sat.BGV", 5)]))
        self.assertTrue(res["ok"], res.get("error"))
        self.assertEqual(res["pin_violations"], ["builtin:sat_anchor:W5"])

    # 13
    def test_no_sunday_variable_exists_for_the_trailing_week(self):
        import re
        from ortools.sat.python import cp_model

        models = []
        original = cp_model.CpSolver.Solve

        def record(solver_self, model):
            models.append([v.name for v in model.Proto().variables])
            return original(solver_self, model)

        data = self.config(sat_weeks=(2, 4, 5))
        data["discourage_consecutive"] = True
        cp_model.CpSolver.Solve = record
        try:
            res = solve_from_dict(data)
        finally:
            cp_model.CpSolver.Solve = original
        self.assertTrue(res["ok"], res.get("error"))
        phantom = re.compile(r"^asgn\[.*,Sun\.\w+,W5\]$|^rep\[.*,Sun\.\w+,W4\]$|W5\.Sun\.")
        for i, names in enumerate(models):
            self.assertEqual([n for n in names if phantom.search(n)], [], f"solve {i}")
        # Not vacuous: an optimising pass built the penalty and reached the 31st.
        self.assertTrue(any("asgn[Tere,Sat.Lead,W5]" in names for names in models))
        self.assertTrue(any("rep[Tere,Sat.Lead,W4]" in names for names in models))
        self.assertTrue(any("asgn[Tere,Sun.Lead,W4]" in names for names in models))

    # 14
    def test_a_refused_trailing_request_suggests_deselecting_it(self):
        nobody_leads = [f"{p} !in week 5 *.*" for p in self.LEADS + self.DEDICATED]
        err = solve_from_dict(self.config(rules=nobody_leads))["error"]
        self.assertIn("Week 5 Saturday: no one available to lead (Sat.Lead)", err)
        self.assertNotIn("Week 5 Sunday", err)
        self.assertIn(self.HINT, err)
        # A refusal that is not about a lead gets it too: a minimum only the 31st could meet.
        generic = solve_from_dict(self.config(rules=["Eli Sat.* == 1", "Eli !in week 5 *.*"]))
        self.assertFalse(generic["ok"])
        self.assertIn("Leads are available", generic["error"])
        self.assertIn(self.HINT, generic["error"])
        # Not named, not suggested.
        plain = solve_from_dict(self.config(
            sat_weeks=(2,), rules=["Eli Sat.* == 1", "Eli !in week 2 *.*"]))
        self.assertFalse(plain["ok"])
        self.assertNotIn("Saturday after the last Sunday", plain["error"])

    # 15
    def test_week_5_seats_are_reported_and_counted(self):
        import re
        res = self.only_anel_and_eli_on_the_31st()
        self.assertTrue(res["ok"], res.get("error"))
        w5 = [s for s in res["unfilled_seats"] if s.startswith("W5 ")]
        for seat in w5:
            self.assertRegex(seat, re.compile(r"^W5 Saturday Sat\.(Lead|BGV) #\d+$"))
        self.assertEqual(sorted(s.split()[2] for s in w5), ["Sat.BGV", "Sat.BGV", "Sat.Lead"])
        full = solve_from_dict(self.config(sat_weeks=(5,)))
        self.assertTrue(full["ok"], full.get("error"))
        seated = sum(len(names) for services in full["schedule"].values()
                     for roles in services.values() for names in roles.values())
        self.assertEqual(sum(full["total_counts"].values()), seated)
        # Week 5 is the only Saturday, so every Saturday count is a week-5 seat.
        self.assertEqual(sum(rc["Sat.Lead"] for rc in full["role_counts"].values()), 2)
        self.assertEqual(sum(rc["Sat.BGV"] for rc in full["role_counts"].values()), 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
