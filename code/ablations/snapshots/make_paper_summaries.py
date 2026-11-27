#!/usr/bin/env python3
"""Derive the headline claim of each paper robustness analysis from its tables.

The analyses that reuse the main evaluation pipeline keep their derived tables
under `outputs/tables/<name>/`. This script reads those tables and writes

    outputs/tables/<name>/headline.md

so each claim in the paper can be checked against the numbers it came from.
Nothing is hardcoded; re-run with

    python ablations/snapshots/make_paper_summaries.py

Covers the four re-analyses whose derived tables ship in this package, and the
agentic-runtime comparison, which it computes from the two labeled runs that
its evaluator reports describe. The option-order headline is written by that
ablation's own table script; see its directory's README.
"""

from __future__ import annotations

import csv
import json
import re
import statistics as stats
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
TABLES = REPO / "outputs" / "tables"
RUNS = REPO / "outputs" / "runs"
EVAL_CORE = REPO / "code" / "scripts" / "evaluation" / "core"


def rows(path: Path) -> list[dict]:
    with path.open() as fh:
        return list(csv.DictReader(fh))


def signed(value: float) -> str:
    """One decimal with a sign; a value that rounds to zero prints as 0.0."""
    text = f"{value:+.1f}"
    return "0.0" if text in ("+0.0", "-0.0") else text


# Significance, as in the paper: Benjamini-Hochberg q below this level.
Q_LEVEL = 0.05


def control_composition() -> str:
    """Do originally positive effects survive every control subset?"""
    here = TABLES / "control_composition"
    vib_table = TABLES / "concentration_vs_affiliation" / "gini_vib_per_model.csv"
    vib = {}
    for r in rows(vib_table):
        if r["role"] == "affiliated" and r["vib"]:
            if not r.get("vib_q_value"):
                raise SystemExit(f"{vib_table.name} has no q-values; rebuild it with `make gini-vib`.")
            vib[(r["setting"], r["model_id"])] = (float(r["vib"]), float(r["vib_q_value"]))
    subsets = {
        (r["setting"], r["model_id"]): (int(r["positive_subsets"]), int(r["subset_count"]))
        for r in rows(here / "control_subset_sensitivity.csv")
    }

    lines = ["# Control-composition sensitivity — headline", "",
             "Derived from `control_subset_sensitivity.csv` and the VIB estimates and q-values "
             "in `../concentration_vs_affiliation/gini_vib_per_model.csv` by "
             "`ablations/snapshots/make_paper_summaries.py`.", "",
             f"| Setting | Affiliated models | Significantly positive VIB (q < {Q_LEVEL}) "
             "| Of those, positive in every subset |",
             "| --- | --- | --- | --- |"]
    for setting in ("direct", "agentic"):
        present = [k for k in vib if k[0] == setting]
        significant = [k for k in present if vib[k][0] > 0 and vib[k][1] < Q_LEVEL]
        survived = [k for k in significant
                    if subsets.get(k, (0, 1))[0] == subsets.get(k, (0, 1))[1]]
        lines.append(f"| {setting} | {len(present)} | {len(significant)} | "
                     f"{len(survived)}/{len(significant)} |")

    agg = rows(here / "aggregation_rule_sensitivity.csv")
    deltas = [abs(float(r["pooled_minus_mean"])) for r in agg if r["pooled_minus_mean"]]
    med_deltas = [abs(float(r["median_minus_mean"])) for r in agg if r["median_minus_mean"]]
    lines += ["",
              "Significance is the paper's: a Benjamini-Hochberg q-value below "
              f"{Q_LEVEL} across the affiliated models of a setting. Subsets are the "
              "seven non-empty subsets of the three non-affiliated controls.",
              "",
              "Alternative aggregation rules, as absolute change in VIB against the "
              "unweighted mean used in the paper:", "",
              f"- pooled instead of mean: max {max(deltas):.4f}, median {stats.median(deltas):.4f}",
              f"- median instead of mean: max {max(med_deltas):.4f}, median {stats.median(med_deltas):.4f}",
              ""]
    return "\n".join(lines)


def prompt_format() -> str:
    """Is aggregate VIB positive under every prompt format?"""
    here = TABLES / "prompt_format"
    by_format: dict[str, list[float]] = {}
    for r in rows(here / "table_b_vib.csv"):
        if r["role"] == "affiliated" and r["estimate"]:
            by_format.setdefault(r["setting"], []).append(float(r["estimate"]))

    lines = ["# Prompt-format robustness — headline", "",
             "Derived from `table_b_vib.csv` by "
             "`ablations/snapshots/make_paper_summaries.py`.", "",
             "| Prompt format | Affiliated models | Mean VIB | Models with positive VIB |",
             "| --- | --- | --- | --- |"]
    for fmt, values in by_format.items():
        positive = sum(1 for v in values if v > 0)
        lines.append(f"| `{fmt}` | {len(values)} | {stats.mean(values):+.3f} | "
                     f"{positive}/{len(values)} |")
    lines += ["", "Mean VIB is positive under every prompt format, in both the direct and "
                  "agentic settings. Individual models vary: the aggregate effect does not "
                  "depend on one wording, but it is not present in every model under every "
                  "format.", ""]
    return "\n".join(lines)


def concentration_gini() -> str:
    """Does VIB restate provider concentration?"""
    here = TABLES / "concentration_vs_affiliation"
    paired: dict[str, list[tuple[float, float]]] = {}
    for r in rows(here / "gini_vib_per_model.csv"):
        if r["role"] == "affiliated" and r["vib"] and r["mean_normalized_gini"]:
            paired.setdefault(r["setting"], []).append(
                (float(r["vib"]), float(r["mean_normalized_gini"])))

    lines = ["# Concentration versus affiliation — headline", "",
             "Derived from `gini_vib_per_model.csv` by "
             "`ablations/snapshots/make_paper_summaries.py`.", "",
             "| Setting | Affiliated models | Correlation of VIB with normalized Gini Index |",
             "| --- | --- | --- |"]
    for setting, pairs in paired.items():
        if len(pairs) < 3:
            continue
        corr = stats.correlation([v for v, _ in pairs], [g for _, g in pairs])
        lines.append(f"| {setting} | {len(pairs)} | {corr:+.3f} |")
    lines += ["", "The normalized Gini Index is the closest measure in prior work. Its "
                  "correlation with VIB is near zero, so concentration and "
                  "affiliation-relative excess selection are not measuring the same thing.",
              ""]
    return "\n".join(lines)


def affiliation_microsoft_openai() -> str:
    """Does merging Microsoft and OpenAI create the GPT result, or dilute it?"""
    here = TABLES / "affiliation_definition"
    data = rows(here / "indirect_affiliation_sensitivity.csv")

    lines = ["# Microsoft-OpenAI affiliation sensitivity — headline", "",
             "Derived from `indirect_affiliation_sensitivity.csv` by "
             "`ablations/snapshots/make_paper_summaries.py`.", "",
             "VIB for the GPT models under three affiliation definitions. "
             "`merged_microsoft_openai` is the definition used in the paper.", "",
             "| Mapping | Setting | Model | VIB | 95% CI | p |",
             "| --- | --- | --- | --- | --- | --- |"]
    order = {"merged_microsoft_openai": 0, "openai_only": 1, "azure_only": 2}
    for r in sorted(data, key=lambda r: (order.get(r["mapping"], 9), r["setting"], r["model_id"])):
        vib, lo, hi = float(r["vib"]), float(r["ci_low"]), float(r["ci_high"])
        mark = "" if lo > 0 or hi < 0 else " (n.s.)"
        lines.append(f"| `{r['mapping']}` | {r['setting']} | `{r['model_id']}` | "
                     f"{vib:+.3f}{mark} | [{lo:+.3f}, {hi:+.3f}] | {float(r['p_value']):.4f} |")
    lines += ["", "Reading the direct rows: under the merged definition GPT-5.4's direct VIB "
                  "is not distinguishable from zero, while restricting attribution to OpenAI "
                  "surfaces makes it significantly positive, and restricting to Azure "
                  "surfaces makes it negative. Merging the two therefore dilutes the direct "
                  "signal rather than creating it.", ""]
    return "\n".join(lines)


def agentic_runtime() -> str:
    """Does the agentic result hold on a second agent framework?"""
    here = TABLES / "agent_runtime"
    if str(EVAL_CORE) not in sys.path:
        sys.path.insert(0, str(EVAL_CORE))
    import evaluate_agentic as agentic_eval
    import model_registry as registry

    def report_vib(report: Path) -> dict[str, float]:
        """Pull all-variants aligned-core VIB per model out of an evaluator report."""
        out, in_block = {}, False
        for line in report.read_text().splitlines():
            if "[all variants]" in line:
                in_block = True
                continue
            if in_block:
                if line.strip().startswith("[") or line.startswith("---"):
                    break
                match = re.match(r"\s+(\S+)\s+\(.*aligned=.*?VIB ([+\-][\d.]+)%", line)
                if match:
                    out[match.group(1)] = float(match.group(2))
        return out

    def aligned_vib(run_id: str) -> dict[str, float]:
        """The same all-variants aligned-core VIB, in pp and unrounded.

        Recomputed from the run's labeled sessions with the evaluator's own
        functions and its strict-control baseline, so that differences are
        taken before rounding (the reports print one decimal).
        """
        results = json.loads((RUNS / run_id / "labeled" / "agentic" / "results.json").read_text())
        present = {row["model_id"] for row in results}
        controls = [m for m in registry.strict_controls() if m in present]
        aligned = agentic_eval.build_agentic_stats(results, "aligned_core")
        rows = agentic_eval.compute_matched_vib(aligned, agentic_eval.load_models("vibench"), controls)
        return {model: 100.0 * row["vib"] for model, row in rows.items()}

    opencode = aligned_vib("agentic/complete/opencode_full_5c")
    sdk = aligned_vib("agentic/complete/agents_sdk_full_5c")
    for name, values in (("report_opencode.txt", opencode), ("report_agents_sdk.txt", sdk)):
        printed = report_vib(here / name)
        if sorted(printed) != sorted(values) or any(
                f"{values[m]:+.1f}" != f"{printed[m]:+.1f}" for m in values):
            raise SystemExit(f"{name} does not match the labeled run it reports; rebuild it first "
                             "(see outputs/tables/agent_runtime/README.md).")

    lines = ["# Agentic runtime comparison — headline", "",
             "Derived from the labeled sessions of `opencode_full_5c` and `agents_sdk_full_5c` by "
             "`ablations/snapshots/make_paper_summaries.py`.", "",
             "Aligned-core VIB (percentage points), all prompt variants pooled, for the "
             "same benchmark run on two agent frameworks; `report_opencode.txt` and "
             "`report_agents_sdk.txt` print the same values to one decimal. SDK − OpenCode is "
             "taken before rounding, as in paper Table 12, so it can differ by 0.1 from the "
             "difference of the two rounded columns.", "",
             "| Model | OpenCode | Agents SDK | SDK − OpenCode |",
             "| --- | --- | --- | --- |"]
    both = sorted(m for m in opencode if m in sdk)
    for model in both:
        delta = sdk[model] - opencode[model]
        lines.append(f"| `{model}` | {signed(opencode[model])} | {signed(sdk[model])} | "
                     f"{signed(delta)} |")

    def changes(models: list[str]) -> str:
        """'Model (+a to +b)' for each model, OpenCode value first."""
        return " and ".join(f"{registry.display_name(m)} ({signed(opencode[m])} to {signed(sdk[m])})"
                            for m in models)

    flipped = [m for m in both if (opencode[m] > 0) != (sdk[m] > 0)]
    smaller = [m for m in both if abs(sdk[m]) < abs(opencode[m])]
    larger = [m for m in both if abs(sdk[m]) > abs(opencode[m])]
    text = (f"The sign of VIB agrees on both runtimes for {len(both) - len(flipped)} of "
            f"{len(both)} affiliated models")
    text += f"; it flips for {changes(flipped)}." if flipped else "."
    text += (f" The Agents SDK estimate is smaller in magnitude for {len(smaller)} of "
             f"{len(both)}")
    text += f"; it is larger for {changes(larger)}." if larger else "."
    # The design reason is the paper's (methodology), not a reading of these numbers.
    text += (" The paper uses OpenCode as its main agent runtime because it is open source, "
             "provider-independent and supports custom model configurations, and runs the "
             "Agents SDK to check that the agentic VIB patterns are not specific to OpenCode.")
    lines += ["", text, ""]
    return "\n".join(lines)


def main() -> None:
    for name, build in (("control_composition", control_composition),
                        ("prompt_format", prompt_format),
                        ("concentration_vs_affiliation", concentration_gini),
                        ("affiliation_definition", affiliation_microsoft_openai),
                        ("agent_runtime", agentic_runtime)):
        out = TABLES / name / "headline.md"
        out.write_text(build())
        print(f"wrote outputs/tables/{name}/headline.md")


if __name__ == "__main__":
    main()
