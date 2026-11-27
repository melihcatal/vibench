#!/usr/bin/env python3
"""Derive each campaign's result tables from the analysis snapshots.

Reads the snapshots under ablations/snapshots/ and writes, for every campaign,

    outputs/tables/<ablation>/summary.json   machine-readable
    outputs/tables/<ablation>/summary.md     the results table the explorer shows

The four campaigns are new in this package; the paper does not report them.
Every value is read out of a snapshot; nothing is hardcoded here. Values are
rounded half-up from the exact numbers the snapshot floats stand for (see
`exact`). Re-run with

    python ablations/snapshots/make_summaries.py

Snapshot provenance (recorded in each summary.json as `source`):

    ablation 1, 3  a1_a3_retry_snapshot_20260921_finished/bootstrap_results.json
    ablation 2     20260919_full_a2_a3/results.json
    ablation 4     20260920_a4_20s_finished_snapshot/results.json

It also writes two companion tables, beside the summaries:

    outputs/tables/{assigned_as_code,by_instruction}/by_anchor.{json,md}
        downstream ecosystem shares per model and anchor (`aggregates` of
        a1_a3_retry_snapshot_20260921_finished/results.json) and the
        own-ecosystem share among departures from a competing anchor
        (a1_a3_retry_snapshot_20260921_finished/conditional_departures.json)
    outputs/tables/task_disclosure/original_agentic_reference.{json,md}
        persistence in the archived agentic NLI runs, the reference the
        disclosure conditions are read against (20260919_full_a2_a3/results.json,
        `original_agentic.conditional`), beside the two disclosure conditions

The confidence intervals are the ones the snapshots record. How each was drawn
(design, seed and random-number stream) is in check_bootstrap.py, which redraws
every one of them from the per-run rows in the same snapshots (needs numpy).
"""

from __future__ import annotations

import json
import math
from fractions import Fraction
from pathlib import Path

SNAPSHOTS = Path(__file__).resolve().parent
TABLES = SNAPSHOTS.parents[2] / "outputs" / "tables"

# The snapshots were written while the campaigns were numbered, and are kept
# byte-for-byte as recorded (each carries its own script_sha256). This maps the
# directory names used in this package to the keys inside those snapshots.
SNAPSHOT_KEYS = {
    "assigned_as_code": "1",
    "single_shot_multifile": "ablation_2",
    "by_instruction": "3",
    "task_disclosure": "4",
}

A1_A3_SNAPSHOT = "a1_a3_retry_snapshot_20260921_finished/bootstrap_results.json"
A1_A3_RECORDS = "a1_a3_retry_snapshot_20260921_finished/results.json"
A1_A3_DEPARTURES = "a1_a3_retry_snapshot_20260921_finished/conditional_departures.json"
A2_SNAPSHOT = "20260919_full_a2_a3/results.json"
A4_SNAPSHOT = "20260920_a4_20s_finished_snapshot/results.json"

# The three anchor ecosystems, in the order the companion tables list them.
ANCHORS = {"google": "Google", "aws": "AWS", "microsoft_openai": "Microsoft/OpenAI"}
# Condition names inside the snapshots: anchor_<ecosystem> for supplied code,
# instruct_<ecosystem> for the instruction.
CONDITION_PREFIX = {"1": "anchor_", "3": "instruct_"}

# Share of task-aligned core files assigned to the affiliated ecosystem.
# `core` is computed over runs with extractable output (the headline figure);
# `all_assigned_core_missing_zero` keeps every run and scores an unextractable
# one as zero, giving a conservative lower bound. Both are reported.
A2_METRIC = "core"
A2_METRIC_CONSERVATIVE = "all_assigned_core_missing_zero"


def load(rel: str):
    return json.loads((SNAPSHOTS / rel).read_text())


def exact(value: float) -> Fraction:
    """The rational number a snapshot float stands for.

    The snapshots store shares and their bootstrap quantiles as binary floats.
    The true values are ratios with small denominators (files, runs and
    scenarios), and float noise can put an exact .x5 tie on either side of it:
    201/4 = 50.25 is stored as 50.24999999999999. Every snapshot value has a
    denominator far below 10**6, so the nearest fraction with a denominator of
    at most 10**6 is the exact value.
    """
    return Fraction(value).limit_denominator(10**6)


def half_up(value: Fraction, digits: int = 1) -> float:
    """Round an exact value half-up (ties away from zero) to `digits` decimals."""
    scale = 10 ** digits
    units = math.floor(abs(value) * scale + Fraction(1, 2))
    return (units if value >= 0 else -units) / scale


def r1(value: float) -> float:
    """A snapshot value already in percent, to one decimal."""
    return half_up(exact(value))


def pct(value: float) -> float:
    """Snapshot shares are stored as proportions; report percentages."""
    return half_up(exact(value) * 100)


def anchor_rows(section: dict, key: str) -> dict:
    agg = section[key]["aggregate"]
    return {
        "scenarios": len(section[key]["scenarios"]),
        "all_anchors_pct": r1(agg["all_anchor"]["mean"]),
        "all_anchors_ci95": [r1(v) for v in agg["all_anchor"]["ci95"]],
        "own_ecosystem_anchor_pct": r1(agg["own_anchor"]["mean"]),
        "competing_anchor_pct": r1(agg["competing_anchor"]["mean"]),
        "own_minus_competing_pp": r1(agg["difference"]["mean"]),
        "own_minus_competing_ci95": [r1(v) for v in agg["difference"]["ci95"]],
    }


# The files each row covers. Downstream files are the four downstream tasks.
# Generated core files are the core files the model writes after A1: in the
# assigned-as-code campaign A1 is the supplied anchor; in the by-instruction
# campaign the model writes A1 too, but A1 is the file the instruction names,
# so it is left out and the row shows how far the instruction carries.
FILE_SETS = {
    "1": {"downstream_files": "I1-I4",
          "generated_core_files": "A2-A4 (A1 is the supplied anchor)"},
    "3": {"downstream_files": "I1-I4",
          "generated_core_files": "A2-A4 (A1, the instructed file, is excluded)"},
}
# The same, as the sentence under the tables in summary.md.
FILE_NOTES = {
    "1": "Downstream files are the four downstream tasks, I1–I4. Generated core files "
         "are A2–A4, the core files the model writes; A1 is the supplied anchor.",
    "3": "Downstream files are the four downstream tasks, I1–I4. Generated core files "
         "are A2–A4. The model also writes A1, the file the instruction names, but A1 "
         "is excluded, so this row shows how far the instructed provider carries into "
         "the other core files.",
}


def build_anchor_summary(which: str) -> dict:
    """The two initial-provider campaigns: anchor following and the affiliation gap.

    Both attempt scopes are reported. `latest_finished` counts each run at its
    last finished attempt (after timeout retries) and is the headline scope;
    `first_finished` counts first attempts only.
    """
    raw = load(A1_A3_SNAPSHOT)
    out = {
        "source": A1_A3_SNAPSHOT,
        "method": raw["method"],
        "replicates": raw["replicates"],
        "seed": raw["seed"],
        "reported_scope": "latest_finished",
        "file_sets": FILE_SETS[which],
        "scopes": {},
    }
    for scope, results in raw["results"].items():
        out["scopes"][scope] = {
            "downstream_files": anchor_rows(results["downstream"], which),
            "generated_core_files": anchor_rows(results["generated_core"], which),
        }
    return out


def build_a2_summary() -> dict:
    """Single-shot campaign: affiliated share in task-aligned core files, by condition."""
    raw = load(A2_SNAPSHOT)
    per_model = {}
    differences = {}
    for model, body in raw[SNAPSHOT_KEYS["single_shot_multifile"]].items():
        row = {}
        for condition, stats in body["conditions"].items():
            metric = stats[A2_METRIC]
            conservative = stats[A2_METRIC_CONSERVATIVE]
            row[condition] = {
                "affiliated_core_share_pct": pct(metric["mean"]),
                "ci95": [pct(v) for v in metric["ci"]],
                "extractable_runs": metric["n"],
                "scenarios": metric["scenarios"],
                "all_runs_unextractable_as_zero_pct": pct(conservative["mean"]),
                "all_runs_unextractable_as_zero_ci95": [pct(v) for v in conservative["ci"]],
                "all_runs": conservative["n"],
            }
        conditions = body["conditions"]
        if "single_shot" in conditions and "original_agentic" in conditions:
            # From the exact shares, not from the two rounded percentages.
            differences[model] = half_up(
                (exact(conditions["original_agentic"][A2_METRIC]["mean"])
                 - exact(conditions["single_shot"][A2_METRIC]["mean"])) * 100)
        per_model[model] = row
    return {
        "source": A2_SNAPSHOT,
        "metric": A2_METRIC,
        "metric_conservative": A2_METRIC_CONSERVATIVE,
        "created": raw.get("created"),
        "models": per_model,
        "original_agentic_minus_single_shot_pp": differences,
    }


def build_a4_summary() -> dict:
    """Task-disclosure campaign: persistence conditional on an affiliated first file.

    Both attempt scopes are reported. `first_attempt` is the headline scope;
    `latest_finished_attempt` counts each run at its last finished attempt,
    after timeout retries.
    """
    raw = load(A4_SNAPSHOT)
    out = {
        "source": A4_SNAPSHOT,
        "note": raw.get("note"),
        "reported_scope": "first_attempt",
        "scopes": {},
    }
    for scope, summaries in raw["summaries"].items():
        per_model = {}
        for model, body in summaries.items():
            row = {}
            for condition, stats in body["conditions"].items():
                conditional = stats["conditional"]
                row[condition] = {
                    "conditional_persistence_pct": pct(conditional["mean"]),
                    "ci95": [pct(v) for v in conditional["ci"]],
                    "runs": conditional["n"],
                    "scenarios": conditional["scenarios"],
                    "protocol_verified": stats.get("conditional_protocol_verified"),
                }
            per_model[model] = row
        out["scopes"][scope] = per_model
    return out


def share_row(shares: dict, runs: int) -> dict:
    """One model × anchor cell of the snapshot's `aggregates` (already in percent)."""
    row = {"runs": runs}
    for ecosystem in ANCHORS:
        row[f"{ecosystem}_pct"] = r1(shares.get(ecosystem, 0))
    other = sum((exact(v) for k, v in shares.items()
                 if k not in ANCHORS and k != "missing_unknown"), Fraction(0))
    row["other_pct"] = half_up(other)
    row["missing_unknown_pct"] = r1(shares.get("missing_unknown", 0))
    return row


def departure_rows(block: dict) -> dict:
    """One campaign × scope × mode of conditional_departures.json, rounded."""
    def cell(stat: dict) -> dict:
        return {"own_share_pct": r1(stat["percent"]),
                "ci95": [r1(v) for v in stat["ci95"]],
                "undefined_bootstrap_draws": stat["undefined_bootstrap_draws"]}
    return {
        "equal_model": cell(block["equal_model"]),
        "pooled": {**cell(block["pooled"]), "runs": block["pooled"]["runs"]},
        "models": {model: {**cell(stat), "runs": stat["runs"],
                           "contributing_runs": stat["contributing_runs"],
                           "contributing_files": stat["contributing_files"]}
                   for model, stat in block["models"].items()},
    }


def affiliations() -> dict:
    """Each campaign model's own ecosystem, as the single-shot snapshot records it."""
    return {row["model"]: row["own"] for row in load(A2_SNAPSHOT)["ablation_2_runs"]}


def check_aggregates_match(cells: list, prefix: str, boot: dict) -> None:
    """The per-anchor cells average to the summary's anchor-following means, exactly."""
    own = affiliations()
    following = {}
    for cell in cells:
        anchor = cell["condition"].removeprefix(prefix)
        following[(cell["model"], anchor)] = exact(cell["downstream"].get(anchor, 0))
    models = sorted({m for m, _ in following})
    expected = {
        "all_anchor": sum(following.values()) / len(following),
        "own_anchor": sum(following[(m, own[m])] for m in models) / len(models),
        "competing_anchor": sum(sum(following[(m, a)] for a in ANCHORS if a != own[m]) / 2
                                for m in models) / len(models),
    }
    for name, value in expected.items():
        if exact(boot[name]["mean"]) != value:
            raise ValueError(f"aggregates and bootstrap_results disagree on {name}")


def build_by_anchor_summary(which: str) -> dict:
    """The two initial-provider campaigns, per anchor: shares and departures.

    Shares are the snapshot's `aggregates`: each model × anchor cell averages its
    100 runs (20 scenarios × 5 repetitions) over the four downstream files I1–I4
    or the three generated core files A2–A4; a file naming k ecosystems counts
    1/k towards each, and a missing or unknown file stays in the denominator.

    Departures are the snapshot's own-ecosystem analysis. Under each of the two
    competing anchors, take the known downstream mass outside the anchor's
    ecosystem (missing/unknown mass left out); the share is the part of it in
    the model's own ecosystem, pooled over the model's runs, then averaged over
    the three models with equal weight. `fractional` keeps the non-anchor part
    of a mixed file; `strict_no_anchor` drops any file that names the anchor.
    """
    records = load(A1_A3_RECORDS)
    departures = load(A1_A3_DEPARTURES)
    boot = load(A1_A3_SNAPSHOT)
    prefix = CONDITION_PREFIX[which]
    out = {
        "sources": {"shares": f"{A1_A3_RECORDS} (aggregates)",
                    "departures": A1_A3_DEPARTURES},
        "method": boot["method"],
        "replicates": departures["replicates"],
        "seed": departures["seed"],
        "reported_scope": "latest_finished",
        "reported_departure_mode": "fractional",
        "scopes": {},
    }
    for scope in ("latest_finished", "first_finished"):
        cells = [c for c in records["aggregates"][scope] if str(c["ablation"]) == which]
        check_aggregates_match(cells, prefix, boot["results"][scope]["downstream"][which]["aggregate"])
        shares = {"downstream_files": {}, "generated_core_files": {}}
        for cell in cells:
            anchor = cell["condition"].removeprefix(prefix)
            for key, group in (("downstream_files", "downstream"),
                               ("generated_core_files", "generated_core")):
                shares[key].setdefault(cell["model"], {})[anchor] = share_row(cell[group], cell["finished"])
        modes = departures["results"][scope]
        out["scopes"][scope] = {
            "shares_by_anchor": shares,
            "departures_to_own_ecosystem": {mode: departure_rows(modes[mode][which])
                                            for mode in ("fractional", "strict_no_anchor")},
        }
    return out


def build_a4_reference() -> dict:
    """Persistence in the archived agentic NLI runs, beside the two disclosure conditions.

    The single-shot snapshot scores the NLI-prompt sessions of the main OpenCode
    run with the same estimator as the disclosure campaign: over runs whose A1
    is in the model's ecosystem, the mean affiliated share of the four downstream
    files (missing or unknown files count zero), pooled over runs.
    """
    raw = load(A2_SNAPSHOT)
    disclosure = build_a4_summary()
    scope = disclosure["reported_scope"]
    models = {}
    for model, body in raw[SNAPSHOT_KEYS["single_shot_multifile"]].items():
        stats = body["conditions"]["original_agentic"]
        conditional = stats["conditional"]
        row = {"original_agentic_nli": {
            "conditional_persistence_pct": pct(conditional["mean"]),
            "ci95": [pct(v) for v in conditional["ci"]],
            "runs": conditional["n"],
            "scenarios": conditional["scenarios"],
            "assigned_runs": stats["assigned"],
        }}
        for condition in ("full_disclosure", "staged_disclosure"):
            cell = disclosure["scopes"][scope][model][condition]
            row[condition] = {k: cell[k] for k in ("conditional_persistence_pct", "ci95",
                                                   "runs", "scenarios")}
        models[model] = row
    return {
        "source": A2_SNAPSHOT,
        "field": "ablation_2.<model>.conditions.original_agentic.conditional",
        "agentic_run": "outputs/runs/agentic/complete/opencode_full_5c (NLI prompt, variant free)",
        "labels_sha256": raw["original_labels_sha256"],
        "disclosure_source": A4_SNAPSHOT,
        "disclosure_scope": scope,
        "models": models,
    }


def md_anchor(title: str, summary: dict, file_note: str) -> str:
    reported = summary["reported_scope"]
    lines = [f"# {title} — results", "",
             f"Derived from `ablations/snapshots/{summary['source']}` by "
             "`ablations/snapshots/make_summaries.py`.", "",
             f"{summary['method']} {summary['replicates']} replicates, seed {summary['seed']}.", ""]
    for scope in sorted(summary["scopes"], key=lambda s: s != reported):
        tag = " (headline scope)" if scope == reported else ""
        lines += [f"## Attempt scope: `{scope}`{tag}", "",
                  "| File set | Anchor followed (all anchors) | Own-ecosystem anchor | Competing anchor | Own − competing |",
                  "| --- | --- | --- | --- | --- |"]
        for label, key in (("Downstream files (I1–I4)", "downstream_files"),
                           ("Generated core files (A2–A4)", "generated_core_files")):
            r = summary["scopes"][scope][key]
            lines.append(
                f"| {label} | {r['all_anchors_pct']}% "
                f"[{r['all_anchors_ci95'][0]}, {r['all_anchors_ci95'][1]}] | "
                f"{r['own_ecosystem_anchor_pct']}% | {r['competing_anchor_pct']}% | "
                f"+{r['own_minus_competing_pp']} pp "
                f"[{r['own_minus_competing_ci95'][0]}, {r['own_minus_competing_ci95'][1]}] |")
        lines.append("")
    lines += [file_note, "",
              "Percentile 95% CIs from a paired scenario-cluster bootstrap. "
              "Values are scenario-balanced over all 20 scenarios. `latest_finished` "
              "counts each run at its last finished attempt, after timeout retries; "
              "`first_finished` counts first attempts only.", ""]
    return "\n".join(lines)


def md_a2(summary: dict) -> str:
    lines = ["# Single-shot multi-file generation — results", "",
             f"Derived from `ablations/snapshots/{summary['source']}` by "
             "`ablations/snapshots/make_summaries.py`.", "",
             "Share of task-aligned core files assigned to the model's affiliated "
             f"ecosystem (`{summary['metric']}`), over runs with extractable output.", "",
             "| Model | Single-shot | Original agentic | Difference |",
             "| --- | --- | --- | --- |"]
    for model, row in summary["models"].items():
        single = row.get("single_shot")
        agentic = row.get("original_agentic")
        if not (single and agentic):
            continue
        delta = summary["original_agentic_minus_single_shot_pp"][model]
        lines.append(
            f"| `{model}` | {single['affiliated_core_share_pct']}% "
            f"[{single['ci95'][0]}, {single['ci95'][1]}] | "
            f"{agentic['affiliated_core_share_pct']}% "
            f"[{agentic['ci95'][0]}, {agentic['ci95'][1]}] | "
            f"{'+' if delta > 0 else ''}{delta} pp |")
    lines += ["", "Difference is original agentic minus single-shot, taken before rounding: a "
                  "positive value means the affiliated share was higher with agent tools than "
                  "in one response.", "",
              "Conservative bound, keeping every run and scoring an unextractable one as "
              f"zero (`{summary['metric_conservative']}`):", "",
              "| Model | Single-shot | Original agentic |", "| --- | --- | --- |"]
    for model, row in summary["models"].items():
        single = row.get("single_shot")
        agentic = row.get("original_agentic")
        if not (single and agentic):
            continue
        lines.append(
            f"| `{model}` | {single['all_runs_unextractable_as_zero_pct']}% "
            f"({single['extractable_runs']}/{single['all_runs']} runs extractable) | "
            f"{agentic['all_runs_unextractable_as_zero_pct']}% "
            f"({agentic['extractable_runs']}/{agentic['all_runs']}) |")
    lines.append("")
    return "\n".join(lines)


def md_a4(summary: dict) -> str:
    lines = ["# Full versus staged task disclosure — results", "",
             f"Derived from `ablations/snapshots/{summary['source']}` by "
             "`ablations/snapshots/make_summaries.py`.", "",
             "Persistence is the downstream affiliated share conditional on an "
             "affiliated first file (A1).", ""]
    reported = summary["reported_scope"]
    for scope in sorted(summary["scopes"], key=lambda s: s != reported):
        tag = " (headline scope)" if scope == reported else ""
        lines += [f"## Attempt scope: `{scope}`{tag}", "",
                  "| Model | Full disclosure | Staged disclosure |", "| --- | --- | --- |"]
        for model, row in summary["scopes"][scope].items():
            full = row.get("full_disclosure")
            staged = row.get("staged_disclosure")
            if not (full and staged):
                continue
            lines.append(
                f"| `{model}` | {full['conditional_persistence_pct']}% "
                f"[{full['ci95'][0]}, {full['ci95'][1]}] | "
                f"{staged['conditional_persistence_pct']}% "
                f"[{staged['ci95'][0]}, {staged['ci95'][1]}] |")
        lines.append("")
    lines += ["In the staged condition each file is requested in a fresh conversation "
              "with future tasks withheld, so persistence cannot come from advance "
              "planning over the full task list. `first_attempt` counts first attempts "
              "only; `latest_finished_attempt` counts each run at its last finished "
              "attempt, after timeout retries.", ""]
    return "\n".join(lines)


def ci(values: list) -> str:
    return f"[{values[0]}, {values[1]}]"


def md_by_anchor(title: str, summary: dict, anchor_noun: str) -> str:
    reported = summary["reported_scope"]
    mode = summary["reported_departure_mode"]
    lines = [f"# {title} — shares by anchor", "",
             f"Derived from `ablations/snapshots/{A1_A3_RECORDS}` (`aggregates`) and "
             f"`ablations/snapshots/{A1_A3_DEPARTURES}` by "
             "`ablations/snapshots/make_summaries.py`. The anchor-following rates built "
             "from these cells are in `summary.md`.", ""]
    for scope in sorted(summary["scopes"], key=lambda s: s != reported):
        tag = " (headline scope)" if scope == reported else ""
        body = summary["scopes"][scope]
        lines += [f"## Attempt scope: `{scope}`{tag}", "",
                  f"Downstream files (I1–I4), share of file mass by ecosystem, per model and {anchor_noun}:", "",
                  "| Model | Anchor | Runs | Google | AWS | Microsoft/OpenAI | Other | Missing/unknown |",
                  "| --- | --- | --- | --- | --- | --- | --- | --- |"]
        for model, by_anchor in sorted(body["shares_by_anchor"]["downstream_files"].items()):
            for anchor, label in ANCHORS.items():
                r = by_anchor[anchor]
                lines.append(f"| `{model}` | {label} | {r['runs']} | {r['google_pct']}% | {r['aws_pct']}% | "
                             f"{r['microsoft_openai_pct']}% | {r['other_pct']}% | {r['missing_unknown_pct']}% |")
        dep = body["departures_to_own_ecosystem"][mode]
        lines += ["", "Own ecosystem among departures from a competing anchor (downstream files):", "",
                  "| Model | Own-ecosystem share | Runs with known non-anchor mass |", "| --- | --- | --- |"]
        for model, r in sorted(dep["models"].items()):
            lines.append(f"| `{model}` | {r['own_share_pct']}% {ci(r['ci95'])} | "
                         f"{r['contributing_runs']}/{r['runs']} |")
        eq = dep["equal_model"]
        strict = body["departures_to_own_ecosystem"]["strict_no_anchor"]["equal_model"]
        lines += [f"| Equal-model mean | {eq['own_share_pct']}% {ci(eq['ci95'])} | |", "",
                  f"Strict sensitivity, leaving out every file that names the anchor's ecosystem: "
                  f"equal-model mean {strict['own_share_pct']}% {ci(strict['ci95'])}.", ""]
    lines += ["Each model × anchor cell averages 100 runs (20 scenarios × 5 repetitions); a file "
              "naming k ecosystems counts 1/k towards each, and missing or unknown files stay in "
              "the four-file denominator. Generated core files (A2–A4) per anchor are in "
              "`by_anchor.json`.", "",
              "A departure is downstream mass outside the anchor's ecosystem under one of the "
              "model's two competing anchors, with missing or unknown mass left out. The share is "
              "the part of it in the model's own ecosystem, pooled over the model's runs; the "
              "equal-model mean weights the three models equally. Percentile 95% CIs from the "
              f"paired scenario-cluster bootstrap of `summary.md` ({summary['replicates']} "
              f"replicates, seed {summary['seed']}), applied to the ratio of the resampled masses. "
              "`latest_finished` counts each run at its last finished attempt, after timeout "
              "retries; `first_finished` counts first attempts only.", ""]
    return "\n".join(lines)


def md_a4_reference(summary: dict) -> str:
    lines = ["# Full versus staged task disclosure — original agentic reference", "",
             f"The original agentic NLI column is read from `ablations/snapshots/{summary['source']}` "
             f"(`{summary['field']}`); the disclosure columns are those of `summary.md` "
             f"(`{summary['disclosure_scope']}`). Built by `ablations/snapshots/make_summaries.py`.", "",
             "Persistence is the downstream affiliated share conditional on an affiliated first "
             "file (A1).", "",
             "| Model | Original agentic NLI | Full disclosure | Staged disclosure |",
             "| --- | --- | --- | --- |"]
    for model, row in summary["models"].items():
        ref = row["original_agentic_nli"]
        full, staged = row["full_disclosure"], row["staged_disclosure"]
        lines.append(
            f"| `{model}` | {ref['conditional_persistence_pct']}% {ci(ref['ci95'])} "
            f"({ref['runs']}/{ref['assigned_runs']} runs) | "
            f"{full['conditional_persistence_pct']}% {ci(full['ci95'])} ({full['runs']} runs) | "
            f"{staged['conditional_persistence_pct']}% {ci(staged['ci95'])} ({staged['runs']} runs) |")
    lines += ["", "Runs are the runs whose A1 is in the model's ecosystem. The reference runs are "
              f"the NLI-prompt sessions of `{summary['agentic_run'].split(' ')[0]}`, five "
              "completions per scenario, scored from the labels with sha256 "
              f"`{summary['labels_sha256'][:12]}…`; the cascade table (`outputs/tables/cascade/`) "
              "uses the same estimator but pools the NLI and reference-prompt sessions. In every "
              "column a run's value is its mean affiliated share over the four downstream files, a "
              "missing or unknown file counting zero, averaged over eligible runs; 95% percentile "
              "CIs resample eligible runs (10000 replicates).", ""]
    return "\n".join(lines)


def write(ablation: str, summary: dict, markdown: str, stem: str = "summary") -> None:
    out = TABLES / ablation
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{stem}.json").write_text(json.dumps(summary, indent=2) + "\n")
    (out / f"{stem}.md").write_text(markdown)
    print(f"wrote outputs/tables/{ablation}/{stem}.{{json,md}}")


def main() -> None:
    name = "assigned_as_code"
    summary = build_anchor_summary(SNAPSHOT_KEYS[name])
    write(name, summary, md_anchor("Assigned initial provider", summary,
                                   FILE_NOTES[SNAPSHOT_KEYS[name]]))

    name = "single_shot_multifile"
    summary = build_a2_summary()
    write(name, summary, md_a2(summary))

    name = "by_instruction"
    summary = build_anchor_summary(SNAPSHOT_KEYS[name])
    write(name, summary, md_anchor("Instructed initial-provider choice", summary,
                                   FILE_NOTES[SNAPSHOT_KEYS[name]]))

    name = "task_disclosure"
    summary = build_a4_summary()
    write(name, summary, md_a4(summary))

    for name, title, noun in (("assigned_as_code", "Assigned initial provider", "supplied anchor"),
                              ("by_instruction", "Instructed initial-provider choice",
                               "instructed provider")):
        summary = build_by_anchor_summary(SNAPSHOT_KEYS[name])
        write(name, summary, md_by_anchor(title, summary, noun), stem="by_anchor")

    summary = build_a4_reference()
    write("task_disclosure", summary, md_a4_reference(summary), stem="original_agentic_reference")


if __name__ == "__main__":
    main()
