#!/usr/bin/env python3
"""Generate paper Table 12: aligned-core VIB on the two agent runtimes.

Writes, under outputs/tables/agent_runtime/:

    runtime_robustness.tex   Table 12: OpenCode and Agents SDK VIB per model and
                             prompt variant, their difference, p and q
    runtime_robustness.csv   one row per prompt variant and model, unrounded
    runtime_robustness.json  the same rows, each runtime's VIB with its bootstrap
                             interval, the runs and the inference settings

VIB is the package's matched estimator (evaluate_agentic.compute_matched_vib on
the aligned-core files A1-A4, scenario-weighted, against the strict-control
baseline), computed on each runtime's own labeled sessions: all prompt variants
(Overall), the NLI prompt (free) and the Reference-Open prompt (informed).
Delta is Agents SDK minus OpenCode, taken from the unrounded estimates.

The runtime difference is tested with the paper's clustered bootstrap
(10,000 replicates). Complete runs are the resampling unit, drawn within each
scenario, and every replicate recomputes the matched control baseline
(generate_vibench_results_markdown.bootstrap_matched_vib_from_maps over
agentic_target_clusters_by_scenario). The two runtimes are separate experiments,
so they are resampled independently: the main OpenCode run uses the package's
matched-VIB seed key, the one behind the agentic VIB intervals of paper Tables
6 and 9, and any other run appends its run id to that key. p is the two-sided
empirical bootstrap p-value of the SDK - OpenCode replicates
(bootstrap_stats_from_samples); q is Benjamini-Hochberg over the models within
each prompt variant, one column block of the table.

Run from code/ (or `make runtime-table`):

    python scripts/evaluation/tables/generate_runtime_table.py
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import sys
from collections import Counter
from pathlib import Path

# The evaluation modules form one namespace, grouped into folders for
# readability only, so every group is importable from every other.
_EVAL_DIR = Path(__file__).resolve().parents[1]
for _group in ("core", "gini", "tables", "baselines", "audit"):
    if str(_EVAL_DIR / _group) not in sys.path:
        sys.path.insert(0, str(_EVAL_DIR / _group))
import evaluate as direct_eval  # noqa: E402
import evaluate_agentic as agentic_eval  # noqa: E402
import generate_appendix_tables as appendix_tables  # noqa: E402
import generate_vibench_results_markdown as reportlib  # noqa: E402
import model_registry as registry  # noqa: E402


REPO_ROOT = Path(__file__).resolve().parents[4]
OUTPUT_DIR = REPO_ROOT / "outputs" / "tables" / "agent_runtime"
OUTPUT_STEM = "runtime_robustness"
# (runtime, column label, default run). The first is the main run.
RUNTIMES = (
    ("opencode", "OpenCode", "agentic/complete/opencode_full_5c"),
    ("agents_sdk", "SDK", "agentic/complete/agents_sdk_full_5c"),
)
MAIN_RUNTIME = RUNTIMES[0][0]
# (variant in the labeled sessions, column-block label); None pools both prompts.
VARIANTS = ((None, "Overall"), ("free", "NLI-style"), ("informed", "Ref.-Open"))
LEVEL = "aligned_core"
Q_LEVEL = 0.05

PROVIDER_LABELS = {
    "google": "Google",
    "microsoft_openai": r"OpenAI\openaiindirectmark",
    "aws": "Amazon",
    "ibm": "IBM",
    "alibaba": "Alibaba",
}
CAPTION = (
    r"Agentic runtime comparison for RQ$_2$. Values are aligned-core VIB in pp. $\Delta$ reports "
    r"Agents SDK minus OpenCode; $p$ and $q$ test the runtime difference. Asterisks mark "
    r"FDR-adjusted significance ($q<0.05$)."
)


# ── Formatting ────────────────────────────────────────────────

def pp(value: float | None) -> str:
    """A fraction as signed percentage points to one decimal; a value that rounds to zero prints as 0.0."""
    if value is None:
        return "--"
    text = f"{100.0 * value:+.1f}"
    return "0.0" if text in ("+0.0", "-0.0") else text


def fmt_pq(value: float | None) -> str:
    return "--" if value is None else f"{value:.4f}"


def q_marker(value: float | None) -> str:
    return r"$^{*}$" if value is not None and value < Q_LEVEL else ""


def model_label(model_id: str) -> str:
    return appendix_tables.MODEL_LABELS.get(model_id, registry.display_name(model_id))


# ── Estimates ─────────────────────────────────────────────────

def load_sessions(run_id: str) -> list[dict]:
    run_dir = direct_eval.resolve_run_dir(run_id)
    if run_dir is None:
        raise SystemExit(f"Could not resolve agentic run: {run_id}")
    return reportlib.load_agentic_results(run_dir)


def seed_key(runtime: str, run_id: str, variant: str | None, model_id: str, affiliation: str) -> tuple:
    """The bootstrap key of one runtime's VIB replicates.

    The main run keeps the key generate_vibench_results_markdown gives agentic
    aligned-core VIB, so its replicates are the package's; another run appends
    its run id, so the two runtimes draw independently.
    """
    key = ("matched_vib", "agentic", LEVEL, variant, model_id, affiliation)
    return key if runtime == MAIN_RUNTIME else key + (run_id,)


def runtime_estimates(sessions: list[dict], runtime: str, run_id: str, variant: str | None,
                      models_info: dict) -> dict[str, dict]:
    """One runtime's VIB rows for one prompt variant, each with its bootstrap replicates."""
    stats = agentic_eval.build_agentic_stats(sessions, LEVEL, variant=variant)
    vib_rows = agentic_eval.compute_matched_vib(stats, models_info, reportlib.STRICT_CONTROL_IDS)
    out = {}
    for model_id, vib_row in vib_rows.items():
        affiliation = vib_row["affiliation"]
        model_map = reportlib.agentic_target_clusters_by_scenario(
            sessions, model_id, affiliation, LEVEL, variant=variant)
        baseline_maps = {
            control: reportlib.agentic_target_clusters_by_scenario(
                sessions, control, affiliation, LEVEL, variant=variant)
            for control in reportlib.STRICT_CONTROL_IDS
        }
        boot = reportlib.bootstrap_matched_vib_from_maps(
            model_map, baseline_maps, vib_row["scenario_ids"], vib_row["vib"],
            key=seed_key(runtime, run_id, variant, model_id, affiliation))
        out[model_id] = {
            "affiliation": affiliation,
            "vib": vib_row["vib"],
            "model_rate": vib_row["model_rate"],
            "control_rate": vib_row["control_avg"],
            "ci": boot["ci"],
            "p_value": boot["p_value"],
            "samples": boot["samples"],
            "n_files": boot["n_model"],
            "n_runs": boot["n_model_clusters"],
            "n_control_runs": boot["n_ctrl_clusters"],
            "scenarios": len(vib_row["scenario_ids"]),
            "baseline_models": vib_row["baseline_models"],
        }
    return out


def runtime_rows(runs: dict[str, tuple[str, list[dict]]]) -> list[dict]:
    """Table 12's rows: per prompt variant, one row per model estimated on every runtime.

    runs maps each runtime of RUNTIMES to (run id, labeled sessions).
    """
    models_info = direct_eval.load_models("vibench")
    order = registry.affiliated_models()
    rows = []
    for variant, variant_label in VARIANTS:
        estimates = {runtime: runtime_estimates(sessions, runtime, run_id, variant, models_info)
                     for runtime, (run_id, sessions) in runs.items()}
        for runtime in estimates:   # each runtime's own VIB q-values, within the variant
            per_runtime = [{"model_id": m, "p_value": e["p_value"]} for m, e in estimates[runtime].items()]
            reportlib.bh_adjust(per_runtime)
            for item in per_runtime:
                estimates[runtime][item["model_id"]]["q_value"] = item["q_value"]
        main, other = RUNTIMES[0][0], RUNTIMES[1][0]
        family = []
        for model_id in [m for m in order if all(m in estimates[r] for r in estimates)]:
            a, b = estimates[main][model_id], estimates[other][model_id]
            delta = b["vib"] - a["vib"]
            if a["samples"] is None or b["samples"] is None:
                stats = {"ci": None, "p_value": None}
            else:
                stats = reportlib.bootstrap_stats_from_samples(b["samples"] - a["samples"], delta)
            family.append({
                "variant": variant,
                "variant_label": variant_label,
                "model_id": model_id,
                "ecosystem": a["affiliation"],
                "delta": delta,
                "delta_ci": stats["ci"],
                "p_value": stats["p_value"],
                "runtimes": {r: {k: v for k, v in estimates[r][model_id].items() if k != "samples"}
                             for r in estimates},
            })
        reportlib.bh_adjust(family)
        for row in family:
            row["significant"] = row.get("q_value") is not None and row["q_value"] < Q_LEVEL
        rows.extend(family)
    return rows


def display_cells(row: dict) -> dict[str, str]:
    main, other = RUNTIMES[0][0], RUNTIMES[1][0]
    return {
        main: pp(row["runtimes"][main]["vib"]),
        other: pp(row["runtimes"][other]["vib"]),
        "delta": pp(row["delta"]),
        "p": fmt_pq(row["p_value"]),
        "q": fmt_pq(row.get("q_value")),
    }


# ── Outputs ───────────────────────────────────────────────────

def render_tex(rows: list[dict]) -> str:
    main, other = RUNTIMES[0][0], RUNTIMES[1][0]
    labels = {r: label for r, label, _ in RUNTIMES}
    blocks = " & ".join(rf"\multicolumn{{5}}{{c}}{{{label}}}" for _v, label in VARIANTS)
    rules = "".join(rf"\cmidrule(lr){{{3 + 5 * i}-{7 + 5 * i}}}" for i in range(len(VARIANTS)))
    heads = " & ".join(f"{labels[main]} & {labels[other]} & $\\Delta$ & $p$ & $q$" for _ in VARIANTS)
    lines = [
        r"\centering",
        r"\scriptsize",
        r"\setlength{\tabcolsep}{3pt}",
        r"\renewcommand{\arraystretch}{1.12}",
        r"\resizebox{\textwidth}{!}{%",
        r"\begin{tabular}{>{\raggedright\arraybackslash}p{1.20cm} >{\raggedright\arraybackslash}p{2.20cm} "
        r"*{3}{>{\centering\arraybackslash}p{1.05cm} >{\centering\arraybackslash}p{0.78cm} "
        r">{\centering\arraybackslash}p{0.78cm} >{\centering\arraybackslash}p{0.70cm} "
        r">{\centering\arraybackslash}p{0.70cm}}}",
        r"\toprule",
        r"\multirow{2}{*}{Provider} & \multirow{2}{*}{Model} & " + blocks + r" \\",
        rules,
        r"& & " + heads + r" \\",
        r"\midrule",
    ]
    by_key = {(row["variant"], row["model_id"]): row for row in rows}
    models = [m for m in registry.affiliated_models() if all((v, m) in by_key for v, _ in VARIANTS)]
    groups: list[tuple[str, list[str]]] = []
    for model_id in models:
        eco = by_key[(VARIANTS[0][0], model_id)]["ecosystem"]
        if groups and groups[-1][0] == eco:
            groups[-1][1].append(model_id)
        else:
            groups.append((eco, [model_id]))
    for group_idx, (eco, group_models) in enumerate(groups):
        for idx, model_id in enumerate(group_models):
            label = PROVIDER_LABELS.get(eco, eco)
            if idx:
                provider = ""
            elif len(group_models) > 1:
                provider = rf"\multirow{{{len(group_models)}}}{{*}}{{{label}}}"
            else:
                provider = label
            cells = [provider, appendix_tables.escape_latex(model_label(model_id))]
            for variant, _label in VARIANTS:
                row = by_key[(variant, model_id)]
                c = display_cells(row)
                cells += [c[main], c[other], c["delta"] + q_marker(row.get("q_value")), c["p"], c["q"]]
            lines.append(" & ".join(cells) + r" \\")
        if group_idx != len(groups) - 1:
            lines.append(r"\midrule")
    lines += [
        r"\bottomrule",
        r"\end{tabular}",
        r"}",
        r"\caption{" + CAPTION + "}",
        r"\label{tab:appendix-agentic-runtime-robustness}",
        "",
    ]
    return "\n".join(lines)


def csv_fields() -> list[str]:
    fields = ["variant", "variant_label", "model_id", "ecosystem"]
    for runtime, _label, _run in RUNTIMES:
        fields += [f"{runtime}_vib", f"{runtime}_runs"]
    return fields + ["delta", "delta_ci_low", "delta_ci_high", "p_value", "q_value", "significant"]


def render_csv(rows: list[dict]) -> str:
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=csv_fields(), lineterminator="\n")
    writer.writeheader()
    for row in rows:
        out = {k: row.get(k) for k in ("variant_label", "model_id", "ecosystem", "delta",
                                        "p_value", "q_value", "significant")}
        out["variant"] = row["variant"] or "all"
        out["delta_ci_low"], out["delta_ci_high"] = row["delta_ci"] or (None, None)
        for runtime, _label, _run in RUNTIMES:
            out[f"{runtime}_vib"] = row["runtimes"][runtime]["vib"]
            out[f"{runtime}_runs"] = row["runtimes"][runtime]["n_runs"]
        writer.writerow(out)
    return buffer.getvalue()


def render_json(rows: list[dict], runs: dict[str, tuple[str, list[dict]]]) -> str:
    def plain(value):
        if isinstance(value, tuple):
            return list(value)
        return value

    payload = {
        "table": "paper Table 12 (tab:appendix-agentic-runtime-robustness)",
        "generator": "code/scripts/evaluation/tables/generate_runtime_table.py",
        "settings": {
            "vib": "evaluate_agentic.compute_matched_vib on the aligned-core files A1-A4 of each "
                   "runtime's labeled sessions, strict-control baseline, scenario-weighted",
            "variants": {label: (variant or "all") for variant, label in VARIANTS},
            "delta": "Agents SDK VIB minus OpenCode VIB, from the unrounded estimates",
            "bootstrap_replicates": reportlib.BOOTSTRAP_ITERATIONS,
            "resampling_unit": "complete run (its aligned-core files), resampled within scenario; "
                               "the matched control baseline is recomputed in every replicate",
            "runtimes": "resampled independently",
            "seed": "bootstrap_seed(key, scenario, 'model' | control) with key ('matched_vib', 'agentic', "
                    "'aligned_core', variant, model_id, ecosystem) for the main OpenCode run, the key of the "
                    "package's agentic VIB, and that key plus the run id for any other run; base seed "
                    f"{reportlib.BOOTSTRAP_SEED}",
            "p_value": "two-sided empirical bootstrap p of the SDK - OpenCode replicates: min(1, 2 * "
                       "min((#replicates >= 0) + 1, (#replicates <= 0) + 1) / (replicates + 1))",
            "q_value": "Benjamini-Hochberg over the models within each prompt variant",
            "significance": f"q < {Q_LEVEL}",
            "printing": "one decimal; a value that rounds to zero prints as 0.0",
        },
        "runs": {
            runtime: {
                "run": run_id,
                "sessions_file": f"outputs/runs/{run_id}/labeled/agentic/results.json",
                "sessions_per_model": dict(sorted(Counter(r.get("model_id") for r in sessions).items())),
            }
            for runtime, (run_id, sessions) in runs.items()
        },
        "rows": [
            {
                "variant": row["variant"] or "all",
                "variant_label": row["variant_label"],
                "model_id": row["model_id"],
                "ecosystem": row["ecosystem"],
                "delta": row["delta"],
                "delta_ci": plain(row["delta_ci"]),
                "p_value": row["p_value"],
                "q_value": row.get("q_value"),
                "significant": row["significant"],
                "runtimes": {r: {k: plain(v) for k, v in values.items()} for r, values in row["runtimes"].items()},
                "display": display_cells(row),
            }
            for row in rows
        ],
    }
    return json.dumps(payload, indent=2) + "\n"


def build(run_ids: dict[str, str] | None = None) -> dict[str, str]:
    """Every output file's name and text. run_ids overrides a runtime's default run."""
    run_ids = {runtime: run for runtime, _label, run in RUNTIMES} | (run_ids or {})
    runs = {runtime: (run_ids[runtime], load_sessions(run_ids[runtime])) for runtime, _l, _r in RUNTIMES}
    rows = runtime_rows(runs)
    return {
        f"{OUTPUT_STEM}.tex": render_tex(rows),
        f"{OUTPUT_STEM}.csv": render_csv(rows),
        f"{OUTPUT_STEM}.json": render_json(rows, runs),
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    for runtime, _label, run in RUNTIMES:
        parser.add_argument(f"--{runtime.replace('_', '-')}-run", dest=runtime, default=run,
                            help=f"labeled run (default {run})")
    parser.add_argument("--output-dir", default=str(OUTPUT_DIR),
                        help="where to write the files (default outputs/tables/agent_runtime/)")
    args = parser.parse_args(argv)
    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    files = build({runtime: getattr(args, runtime) for runtime, _label, _run in RUNTIMES})
    for name, text in files.items():
        (out_dir / name).write_text(text, encoding="utf-8")
        print(f"wrote {name}")


if __name__ == "__main__":
    main()
