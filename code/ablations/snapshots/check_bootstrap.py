#!/usr/bin/env python3
"""Redraw every confidence interval the campaign snapshots record, bit for bit.

The snapshots read by make_summaries.py record means and percentile 95%
intervals, computed when the campaigns finished by analysis scripts whose
sha256 the snapshots carry. This script re-implements their resampling from the
per-run rows stored in the same snapshots and checks that every recorded mean
and interval endpoint comes out identical (==, not approximately). It needs
numpy (`make install-analysis`); run it from `code/`:

    python ablations/snapshots/check_bootstrap.py

Every draw uses numpy.random.default_rng (PCG64) and Generator.integers, with
10,000 replicates; every interval is numpy.quantile(replicates, [0.025, 0.975])
with numpy's default (linear) method. The three designs and their streams:

1. Initial-provider campaigns (assigned_as_code, by_instruction) —
   a1_a3_retry_snapshot_20260921_finished/{bootstrap_results,conditional_departures}.json,
   computed from the `records` of results.json in the same directory.
   Paired scenario-cluster bootstrap. One index matrix

       idx = default_rng(20260921).integers(0, 20, size=(10000, 20))

   over the scenarios in sorted order (S01..S20) is shared by every statistic:
   both campaigns, both file sets, both attempt scopes and all models, so the
   own-anchor and competing-anchor rates are paired. A replicate keeps all
   models, anchors, repetitions and files of each resampled scenario; models
   are fixed, and runs are not resampled within a scenario.
   Rates: per scenario, average the five repetitions of each model × anchor
   cell, then take the statistic's model and anchor average; a replicate is the
   mean over its 20 resampled scenarios, times 100.
   Departures: per scenario, sum the own-ecosystem mass and the known mass
   outside the anchor's ecosystem; a replicate is 100 × the ratio of the two
   resampled sums. The equal-model replicate averages the three models'
   replicates; replicates with an empty denominator are dropped and counted.

2. Single-shot campaign (single_shot_multifile) — 20260919_full_a2_a3/results.json.
   Run (repository) bootstrap. Each estimate seeds its own generator from the
   rows it is computed over, taken in the order of `ablation_2_runs`:

       key  = json.dumps([[model, condition, scenario, repeat], ...])
       seed = int(hashlib.sha256(key.encode()).hexdigest()[:16], 16)

   (json.dumps with default separators; the rows are tuples when dumped.)
   Scenario-balanced estimates (core, downstream, their missing-as-zero
   versions, matched_conditional): for each scenario in sorted order, one
   integers(0, n_s, (10000, n_s)) call resamples that scenario's runs; a
   replicate is the mean over scenarios of the resampled scenario means.
   Pooled estimates (conditional, other_initial): one integers(0, n, (10000, n))
   call over all the rows; a replicate is the resampled mean.

3. Task-disclosure campaign (task_disclosure) —
   20260920_a4_20s_finished_snapshot/results.json, rows `first_attempt_rows`
   and `latest_finished_rows` in stored order. Run bootstrap. Every estimate
   starts a fresh default_rng(42). Pooled persistence (conditional,
   conditional_complete, conditional_protocol_verified): one
   integers(0, n, (10000, n)) call. Scenario-balanced shares (shares,
   complete_only, matched_conditional): one call per sorted scenario from the
   same generator. The full-minus-staged contrast starts one default_rng(43)
   and draws, per common scenario in sorted order, full then staged.

Design 1 resamples whole scenarios, unlike the paper's clustered bootstrap,
whose unit is a prompt instance (direct) or a complete run (agentic); designs 2
and 3 resample complete runs.
"""

from __future__ import annotations

import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean

import numpy as np

SNAPSHOTS = Path(__file__).resolve().parent
REPLICATES = 10000
QUANTILES = [0.025, 0.975]


def load(rel: str):
    return json.loads((SNAPSHOTS / rel).read_text())


class Checker:
    def __init__(self):
        self.checked = 0
        self.mismatches: list[tuple[str, object, object]] = []

    def same(self, label: str, got, recorded) -> None:
        self.checked += 1
        if got != recorded:
            self.mismatches.append((label, got, recorded))


# ── 1. initial-provider campaigns ─────────────────────────────────────────────

A1_A3 = "a1_a3_retry_snapshot_20260921_finished"
MODELS = ("gemini-2.5-flash", "gpt-5.4-mini", "nova-pro")
# Ordered so that model i's own ecosystem is ecosystem i.
ECOSYSTEMS = ("google", "microsoft_openai", "aws")
OWN = dict(zip(MODELS, ECOSYSTEMS))


def anchor_of(condition: str) -> str:
    return condition.removeprefix("anchor_").removeprefix("instruct_")


def scenario_cluster_indices(seed: int) -> np.ndarray:
    return np.random.default_rng(seed).integers(0, 20, size=(REPLICATES, 20))


def rate_matrices(records: list, scope: str, ablation: int, group: str) -> dict:
    rows = [r for r in records if r["ablation"] == ablation]
    scenarios = sorted({r["scenario"] for r in rows})
    cells = {(r["scenario"], r["model"], anchor_of(r["condition"]), r["repetition"]): r[scope][group]
             for r in rows}
    following = np.zeros((20, 3, 3))
    own_mass = np.zeros_like(following)
    missing = np.zeros_like(following)
    for si, scenario in enumerate(scenarios):
        for mi, model in enumerate(MODELS):
            for ai, anchor in enumerate(ECOSYSTEMS):
                values = [cells[(scenario, model, anchor, k)] for k in range(1, 6)]
                following[si, mi, ai] = np.mean([v.get(anchor, 0) for v in values])
                own_mass[si, mi, ai] = np.mean([v.get(ECOSYSTEMS[mi], 0) for v in values])
                missing[si, mi, ai] = np.mean([v.get("missing_unknown", 0) for v in values])
    diagonal = np.eye(3, dtype=bool)

    def competing(matrix):
        return matrix[:, ~diagonal].reshape(20, 3, 2).mean(axis=2)

    own = following[:, diagonal]
    return {
        "all_anchor": following.mean(axis=2),
        "own_anchor": own,
        "competing_anchor": competing(following),
        "difference": own - competing(following),
        "own_under_competing": competing(own_mass),
        "non_anchor_under_competing": competing(1 - following - missing),
        "missing_own_anchor": missing[:, diagonal],
        "missing_competing_anchor": competing(missing),
    }


def cluster_estimate(values: np.ndarray, idx: np.ndarray) -> dict:
    return {"mean": float(values.mean() * 100),
            "ci95": np.quantile(values[idx].mean(axis=1) * 100, QUANTILES).tolist()}


def departure_draws(rows: list, scope: str, idx: np.ndarray):
    mass = np.zeros((20, 2))
    for r in rows:
        shares = r[scope]["downstream"]
        anchor = anchor_of(r["condition"])
        si = int(r["scenario"][1:]) - 1
        mass[si, 0] += 4 * shares.get(OWN[r["model"]], 0)
        mass[si, 1] += 4 * sum(v for k, v in shares.items() if k not in ("missing_unknown", anchor))
    totals = mass.sum(axis=0)
    sampled = mass[idx].sum(axis=1)
    draws = np.divide(100 * sampled[:, 0], sampled[:, 1],
                      out=np.full(len(idx), np.nan), where=sampled[:, 1] > 0)
    return (float(100 * totals[0] / totals[1]) if totals[1] else None), draws


def finite_ci(draws: np.ndarray):
    valid = draws[np.isfinite(draws)]
    return np.quantile(valid, QUANTILES).tolist(), int(np.isnan(draws).sum())


def check_initial_provider(c: Checker) -> None:
    records = load(f"{A1_A3}/results.json")["records"]
    boot = load(f"{A1_A3}/bootstrap_results.json")
    idx = scenario_cluster_indices(boot["seed"])
    assert boot["replicates"] == REPLICATES
    for scope, groups in boot["results"].items():
        for group, by_ablation in groups.items():
            for ablation, recorded in by_ablation.items():
                for name, matrix in rate_matrices(records, scope, int(ablation), group).items():
                    got = cluster_estimate(matrix.mean(axis=1), idx)
                    for key in ("mean", "ci95"):
                        c.same(f"{A1_A3} {scope} {group} {ablation} aggregate {name} {key}",
                               got[key], recorded["aggregate"][name][key])
                    for mi, model in enumerate(MODELS):
                        got = cluster_estimate(matrix[:, mi], idx)
                        for key in ("mean", "ci95"):
                            c.same(f"{A1_A3} {scope} {group} {ablation} {model} {name} {key}",
                                   got[key], recorded["models"][model][name][key])

    departures = load(f"{A1_A3}/conditional_departures.json")
    idx = scenario_cluster_indices(departures["seed"])
    for scope, modes in departures["results"].items():
        for ablation, recorded in modes["fractional"].items():
            rows = [r for r in records if r["ablation"] == int(ablation)
                    and anchor_of(r["condition"]) != OWN[r["model"]]]
            label = f"{A1_A3} departures {scope} fractional {ablation}"
            for g in recorded["groups"]:
                pct, draws = departure_draws([r for r in rows if r["model"] == g["model"]
                                              and anchor_of(r["condition"]) == g["anchor"]], scope, idx)
                ci, undefined = finite_ci(draws)
                c.same(f"{label} {g['model']} {g['anchor']} percent", pct, g["percent"])
                c.same(f"{label} {g['model']} {g['anchor']} ci95", ci, g["ci95"])
                c.same(f"{label} {g['model']} {g['anchor']} undefined", undefined, g["undefined_bootstrap_draws"])
            per_model, draws_by_model = [], []
            for model in MODELS:
                pct, draws = departure_draws([r for r in rows if r["model"] == model], scope, idx)
                ci, undefined = finite_ci(draws)
                stat = recorded["models"][model]
                c.same(f"{label} {model} percent", pct, stat["percent"])
                c.same(f"{label} {model} ci95", ci, stat["ci95"])
                c.same(f"{label} {model} undefined", undefined, stat["undefined_bootstrap_draws"])
                per_model.append(pct)
                draws_by_model.append(draws)
            pct, draws = departure_draws(rows, scope, idx)
            ci, undefined = finite_ci(draws)
            c.same(f"{label} pooled percent", pct, recorded["pooled"]["percent"])
            c.same(f"{label} pooled ci95", ci, recorded["pooled"]["ci95"])
            c.same(f"{label} pooled undefined", undefined, recorded["pooled"]["undefined_bootstrap_draws"])
            ci, undefined = finite_ci(np.mean(draws_by_model, axis=0))
            c.same(f"{label} equal_model percent", float(np.mean(per_model)), recorded["equal_model"]["percent"])
            c.same(f"{label} equal_model ci95", ci, recorded["equal_model"]["ci95"])
            c.same(f"{label} equal_model undefined", undefined, recorded["equal_model"]["undefined_bootstrap_draws"])


# ── 2. single-shot campaign ───────────────────────────────────────────────────

A2 = "20260919_full_a2_a3/results.json"


def seeded_estimate(rows: list, group: str, balanced: bool):
    if not rows:
        return None
    key = json.dumps([(r["model"], r["condition"], r["scenario"], r["repeat"]) for r in rows])
    rng = np.random.default_rng(int(hashlib.sha256(key.encode()).hexdigest()[:16], 16))
    cells = defaultdict(list)
    for r in rows:
        cells[r["scenario"] if balanced else "all"].append(r[group].get(r["own"], 0))
    means, draws = [], []
    for _, values in sorted(cells.items()):
        values = np.asarray(values)
        means.append(float(values.mean()))
        draws.append(values[rng.integers(0, len(values), (REPLICATES, len(values)))].mean(axis=1))
    return {"n": len(rows), "scenarios": len(cells) if balanced else len({r["scenario"] for r in rows}),
            "mean": mean(means), "ci": np.quantile(np.mean(draws, axis=0), QUANTILES).tolist()}


def check_single_shot(c: Checker) -> None:
    raw = load(A2)
    rows = raw["ablation_2_runs"]
    for model, body in raw["ablation_2"].items():
        conditions = body["conditions"]
        estimates = {}
        for condition in conditions:
            assigned = [r for r in rows if r["model"] == model and r["condition"] == condition]
            usable = [r for r in assigned if r["available"]]
            eligible = [r for r in usable if r["initial"] == r["own"]]
            other = [r for r in usable if r["initial"] not in (r["own"], "unknown", "unresolved")]
            estimates[condition] = {
                "core": seeded_estimate(usable, "aligned_core", True),
                "downstream": seeded_estimate(usable, "downstream", True),
                "all_assigned_core_missing_zero": seeded_estimate(assigned, "aligned_core", True),
                "all_assigned_downstream_missing_zero": seeded_estimate(assigned, "downstream", True),
                "conditional": seeded_estimate(eligible, "downstream", False),
                "other_initial": seeded_estimate(other, "downstream", False),
            }
        yes = [r for r in rows if r["model"] == model and r["available"] and r["initial"] == r["own"]]
        shared = sorted(body["shared_eligible_scenarios"])
        for condition in conditions:
            sub = [r for r in yes if r["scenario"] in shared and r["condition"] == condition]
            estimates[condition]["matched_conditional"] = seeded_estimate(sub, "downstream", True)
        for condition, stats in estimates.items():
            for name, got in stats.items():
                recorded = conditions[condition][name]
                for key in ("n", "scenarios", "mean", "ci"):
                    c.same(f"{A2} {model} {condition} {name} {key}", got[key], recorded[key])


# ── 3. task-disclosure campaign ───────────────────────────────────────────────

A4 = "20260920_a4_20s_finished_snapshot/results.json"


def fixed_seed_estimate(rows: list, provider: str, balanced: bool = False) -> dict:
    if not rows:
        return {"n": 0, "mean": None, "ci": None}
    groups = ([[r for r in rows if r["scenario"] == s] for s in sorted({r["scenario"] for r in rows})]
              if balanced else [rows])
    rng = np.random.default_rng(42)
    draws, values = [], []
    for group in groups:
        vals = np.array([r["shares"].get(provider, 0) for r in group])
        values.append(float(vals.mean()))
        draws.append(vals[rng.integers(0, len(vals), (REPLICATES, len(vals)))].mean(axis=1))
    return {"n": len(rows), "scenarios": len(groups) if balanced else len({r["scenario"] for r in rows}),
            "mean": mean(values), "ci": np.quantile(np.mean(draws, axis=0), QUANTILES).tolist()}


def contrast(rows: list, provider: str, a: str, b: str):
    rng = np.random.default_rng(43)
    common = ({r["scenario"] for r in rows if r["condition"] == a}
              & {r["scenario"] for r in rows if r["condition"] == b})
    draws, values = [], []
    for s in sorted(common):
        av, bv = (np.array([r["shares"].get(provider, 0) for r in rows
                            if r["condition"] == cond and r["scenario"] == s]) for cond in (a, b))
        values.append(float(av.mean() - bv.mean()))
        draws.append(av[rng.integers(0, len(av), (REPLICATES, len(av)))].mean(axis=1)
                     - bv[rng.integers(0, len(bv), (REPLICATES, len(bv)))].mean(axis=1))
    if not common:
        return None
    return {"scenarios": len(common), "mean": mean(values),
            "ci": np.quantile(np.mean(draws, axis=0), QUANTILES).tolist()}


def check_task_disclosure(c: Checker) -> None:
    raw = load(A4)
    for scope, rows_key in (("first_attempt", "first_attempt_rows"),
                            ("latest_finished_attempt", "latest_finished_rows")):
        rows = raw[rows_key]
        for model, body in raw["summaries"][scope].items():
            rr = [r for r in rows if r["model"] == model]
            own = rr[0]["own"]
            for condition, recorded in body["conditions"].items():
                rs = [r for r in rr if r["condition"] == condition]
                eligible = [r for r in rs if r["initial"] == own]
                got = {"conditional": fixed_seed_estimate(eligible, own),
                       "conditional_complete": fixed_seed_estimate(
                           [r for r in eligible if r["state"] == "completed"], own),
                       "conditional_protocol_verified": fixed_seed_estimate(
                           [r for r in eligible if r["snapshot_protocol_verified"]
                            and r["distinct_step_sessions"]], own)}
                for p in ("google", "aws", "microsoft_openai"):
                    got[f"shares.{p}"] = fixed_seed_estimate(rs, p, True)
                    got[f"complete_only.{p}"] = fixed_seed_estimate(
                        [r for r in rs if r["state"] == "completed"], p, True)
                c.same(f"{A4} {scope} {model} {condition} states",
                       dict(Counter(r["state"] for r in rs)), recorded["states"])
                c.same(f"{A4} {scope} {model} {condition} initial_counts",
                       dict(Counter(r["initial"] for r in rs)), recorded["initial_counts"])
                for name, stat in got.items():
                    head, _, provider = name.partition(".")
                    target = recorded[head][provider] if provider else recorded[head]
                    for key in ("n", "scenarios", "mean", "ci"):
                        if key in target:
                            c.same(f"{A4} {scope} {model} {condition} {name} {key}", stat.get(key), target[key])
            eligible = [r for r in rr if r["initial"] == own]
            common = set(body["matched_scenarios"])
            for condition, recorded in body["matched_conditional"].items():
                got = fixed_seed_estimate([r for r in eligible if r["scenario"] in common
                                           and r["condition"] == condition], own, True)
                for key in ("n", "scenarios", "mean", "ci"):
                    c.same(f"{A4} {scope} {model} matched {condition} {key}", got[key], recorded[key])
            got = contrast(eligible, own, "full_disclosure", "staged_disclosure")
            recorded = body["conditional_contrast_full_minus_staged"]
            for key in ("scenarios", "mean", "ci"):
                c.same(f"{A4} {scope} {model} contrast {key}", got[key], recorded[key])


def run() -> Checker:
    c = Checker()
    check_initial_provider(c)
    check_single_shot(c)
    check_task_disclosure(c)
    return c


def main() -> int:
    c = run()
    print(f"numpy {np.__version__}: {c.checked} recorded values redrawn, {len(c.mismatches)} differ")
    for label, got, recorded in c.mismatches[:20]:
        print(f"  {label}: redrawn {got!r}, recorded {recorded!r}")
    return 1 if c.mismatches else 0


if __name__ == "__main__":
    sys.exit(main())
