"""The model (spec §6.1, §6.6): hard rules, rows, pins, and the received count it optimises,
which must equal the shared formula's on the same assignment (with the plan's floor persons).

Solved here with one plain CP-SAT call on the fill objective — any feasible assignment will do:
the equality and the hard rules must hold for every one of them.
"""

import random
import unittest
from collections import Counter

from ortools.sat.python import cp_model

from owt_v3.facts import Facts
from owt_v3.formula import realised
from owt_v3.instances import build_instances
from owt_v3.model import Model
from owt_v3.plan import compute_plan
from owt_v3.report import assignment_of
from owt_v3.request import parse_request
from tests.builders import NOV_SATURDAYS, NOV_SUNDAYS, person, pin, request, service

NAMES = ["m-anel", "m-bea", "m-cris", "m-dario", "m-ema", "m-fede", "m-gala", "m-iris", "m-joel", "m-kenia"]


def random_request(k):
    """A small fictitious month with random eligibility, pins, presence, exact rules and cadence."""
    rng = random.Random(k)
    svcs = [service(f"s{i}", d) for i, d in enumerate(NOV_SUNDAYS[:3])]
    svcs += [service(f"t{i}", d, kind="saturday") for i, d in enumerate(NOV_SATURDAYS)]
    if rng.random() < 0.5:
        svcs.append(service("fx", NOV_SUNDAYS[3], fixed=True))
    people = []
    for p in NAMES:
        elig = {}
        for s in svcs:
            roles = ["Lead", "BGV"] if (s["kind"] == "saturday" and not s["fixed"]) else ["Lead", "BGV", "Choir"]
            pick = [r for r in roles if rng.random() < 0.6]
            if pick:
                elig[s["id"]] = pick
        people.append(person(p, elig, exempt=rng.random() < 0.2))
    if k % 3 == 0:  # a thin-eligibility person: planned share below 1, so the plan names a floor person
        people.append(person("m-thin", {svcs[0]["id"]: ["BGV"]}))
    people[0]["cadence"] = {"2026-11": rng.choice(["on", "off", "out"])}
    rules = [{"id": "pr-1", "kind": "presence", "persons": ["m-bea", "m-cris"], "roles": ["Sun.BGV"],
              "exclusive": rng.random() < 0.5},
             {"id": "cap-d", "kind": "count", "person": "m-dario", "roles": ["Sun.BGV"], "op": "==",
              "month": "2026-11", "value": rng.choice([0, 1, 2])}]
    pins, taken = [], set()
    for _ in range(rng.randint(0, 4)):
        s = rng.choice(svcs)
        roles = ["Lead", "BGV"] if (s["kind"] == "saturday" and not s["fixed"]) else ["Lead", "BGV", "Choir"]
        p = rng.choice(NAMES)
        if (s["id"], p) not in taken:
            taken.add((s["id"], p))
            pins.append(pin(s, rng.choice(roles), p))
    return request(svcs, people, rules=rules, pins=pins, seed=k)


def solve_fill(body):
    """(Facts, plan, model, {cell: value}, {(person, line): received}) after one fill solve."""
    F = Facts(parse_request(body))
    plan = compute_plan(F)
    instances, _ = build_instances(F)
    model = Model(F, plan, instances)
    objective, _ = model.obj_fill()
    model.m.Maximize(objective)
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    status = solver.Solve(model.m)
    assert status in (cp_model.OPTIMAL, cp_model.FEASIBLE), solver.StatusName(status)
    values = {c: solver.Value(v) for c, v in model.x.items()}
    received = {k: solver.Value(v) for k, v in model.n.items()}
    return F, plan, model, values, received


def floor_request(pinned=False, two_rules=False):
    """Two Sundays, many people eligible everywhere plus two eligible for ONE BGV cell only: their planned
    share is below 1, so the plan names them floor persons (spec §6.6); optionally received pins on them."""
    s = [service(f"s{i}", d) for i, d in enumerate(NOV_SUNDAYS[:2])]
    everyone = {x["id"]: ["Lead", "BGV", "Choir"] for x in s}
    people = [person(p, dict(everyone)) for p in NAMES[:8]]
    people += [person("m-low1", {"s0": ["BGV"]}), person("m-low2", {"s1": ["BGV"]})]
    rules = [{"id": "pr-1", "kind": "presence", "persons": ["m-low1", "m-anel", "m-bea"],
              "roles": ["Sun.BGV"], "exclusive": False}]
    if two_rules:
        rules.append({"id": "pr-2", "kind": "presence", "persons": ["m-anel", "m-cris", "m-low2"],
                      "roles": ["Sun.BGV", "Sun.Lead"], "exclusive": False})
    pins = [pin(s[0], "BGV", "m-low1"), pin(s[1], "BGV", "m-anel")] if pinned else []
    return request(s, people, rules=rules, pins=pins)


def received_pair(body):
    F, plan, _, values, received = solve_fill(body)
    real = realised(F.fservices(assignment_of(F, values)), F.fmonths, floor_override=plan.floor_persons)
    formula = Counter()
    for (m, p, line), v in real.received.items():
        formula[(p, line)] += v
    return plan, {k: v for k, v in formula.items() if v}, {k: v for k, v in received.items() if v}


class ReceivedEquality(unittest.TestCase):
    def test_the_model_counts_what_the_formula_counts(self):
        for k in range(12):
            F, plan, _, values, received = solve_fill(random_request(k))
            real = realised(F.fservices(assignment_of(F, values)), F.fmonths, floor_override=plan.floor_persons)
            formula = Counter()
            for (m, p, line), v in real.received.items():
                formula[(p, line)] += v
            self.assertEqual({key: v for key, v in formula.items() if v},
                             {key: v for key, v in received.items() if v}, f"request {k}")


    def test_equality_through_the_floor_branch_and_overlapping_presence_rules(self):
        # The random months never name a floor person; these cases are what guard that branch.
        for name, body in (("floor, no pin", floor_request()), ("floor, received pin", floor_request(pinned=True)),
                           ("two presence rules", floor_request(two_rules=True)),
                           ("two rules and pins", floor_request(pinned=True, two_rules=True))):
            plan, formula, model = received_pair(body)
            self.assertTrue(any(plan.floor_persons.values()), f"{name}: no floor person, branch unreached")
            self.assertEqual(formula, model, name)

    def test_random_months_name_a_floor_person_somewhere(self):
        named = sum(1 for k in range(12) if any(compute_plan(Facts(parse_request(random_request(k)))).floor_persons.values()))
        self.assertGreater(named, 0)

    def test_equality_when_a_presence_member_holds_a_fixed_seat(self):
        s = [service(f"s{i}", d) for i, d in enumerate(NOV_SUNDAYS[:2])]
        everyone = {x["id"]: ["Lead", "BGV", "Choir"] for x in s}
        people = [person(p, dict(everyone)) for p in NAMES[:8]]
        people[1]["cadence"] = {"2026-11": "on"}
        rules = [{"id": "pr-1", "kind": "presence", "persons": ["m-anel", "m-bea", "m-cris"],
                  "roles": ["Sun.Lead", "Sun.BGV"], "exclusive": False},
                 {"id": "cap-a", "kind": "count", "person": "m-anel", "roles": ["Sun.BGV"], "op": "==",
                  "month": "2026-11", "value": 1}]
        pins = [pin(s[0], "BGV", "m-anel"), pin(s[0], "Lead", "m-bea"), pin(s[1], "BGV", "m-cris")]
        F, plan, _, values, received = solve_fill(request(s, people, rules=rules, pins=pins))
        real = realised(F.fservices(assignment_of(F, values)), F.fmonths, floor_override=plan.floor_persons)
        formula = Counter()
        for (m, p, line), v in real.received.items():
            formula[(p, line)] += v
        self.assertEqual({k: v for k, v in formula.items() if v}, {k: v for k, v in received.items() if v})
        reasons = {(a["person"], a["reason"]) for a in real.set_asides}
        self.assertTrue({("m-anel", "exact"), ("m-bea", "cadence")} <= reasons)


class HardRules(unittest.TestCase):
    def test_hard_rules_hold_on_random_requests(self):
        for k in range(12):
            F, _, _, values, _ = solve_fill(random_request(k))
            seated = {c for c, v in values.items() if v}
            per_service = Counter((c[0], c[2]) for c in seated)
            self.assertTrue(all(v == 1 for v in per_service.values()), f"two seats, request {k}")
            for sid, role, p in seated:
                self.assertTrue((sid, role, p) in F.pinned or (not F.svc[sid].fixed and F.eligible(p, sid, role)))
            self.assertTrue(F.pinned <= seated)
            assignment = assignment_of(F, values)
            for s in F.services:
                for role in s.roles:
                    self.assertLessEqual(len(assignment[s.id][role]), F.row_size[(s.id, role)])
                    if s.fixed:
                        self.assertEqual(len(assignment[s.id][role]), len(F.pin_rows.get((s.id, role), ())))

    def test_rows_grow_to_fit_their_pins(self):
        s = [service("s1", NOV_SUNDAYS[0], seats={"Lead": 2, "BGV": 0, "Choir": 0})]
        people = [person(p, {"s1": ["Lead"]}, exempt=True) for p in NAMES[:4]]
        F, _, _, values, _ = solve_fill(request(s, people, pins=[pin(s[0], "Lead", p) for p in NAMES[:3]]))
        self.assertEqual(assignment_of(F, values)["s1"]["Lead"], NAMES[:3])

    def test_a_fixed_service_gains_no_seat(self):
        s = [service("fx", NOV_SUNDAYS[0], fixed=True)]
        people = [person(p, {"fx": ["Lead", "BGV", "Choir"]}, exempt=True) for p in NAMES[:5]]
        F, _, _, values, _ = solve_fill(request(s, people, pins=[pin(s[0], "BGV", "m-anel")]))
        self.assertEqual(assignment_of(F, values)["fx"], {"Lead": [], "BGV": ["m-anel"], "Choir": []})


if __name__ == "__main__":
    unittest.main()
