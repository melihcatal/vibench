#!/usr/bin/env python3
"""Generate prompt-specific normalized-GI and VIB tables with bootstrap CIs."""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import sys as _sys
from pathlib import Path as _Path
# The evaluation modules form one namespace, grouped into folders for
# readability only, so every group is importable from every other.
_EVAL_DIR = _Path(__file__).resolve().parents[1]
for _group in ("core", "gini", "tables", "baselines", "audit"):
    _sys.path.insert(0, str(_EVAL_DIR / _group))
import evaluate as direct_eval  # noqa: E402
import evaluate_agentic as agentic_eval  # noqa: E402
import generate_vibench_results_markdown as reportlib  # noqa: E402
from evaluate_gini import compute_rows, flatten_agentic_results  # noqa: E402
from generate_gini_vib_comparison import (  # noqa: E402
    STRICT_CONTROLS,
    bootstrap_mean_ci,
    model_metadata,
)

_TABLES_DIR = Path(__file__).resolve().parents[4] / "outputs" / "tables"


SETTINGS = (
    ("direct_nli", "Direct NLI"),
    ("direct_fim", "Direct FIM"),
    ("direct_reference_open", "Direct REF"),
    ("agentic_free", "Agentic NLI"),
    ("agentic_informed", "Agentic REF"),
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build prompt-specific GI/VIB tables with 95% bootstrap CIs.")
    parser.add_argument("--direct-run", default="direct/complete/full_5c")
    parser.add_argument("--agentic-run", default="agentic/complete/opencode_full_5c")
    parser.add_argument("--output-dir", type=Path, default=_TABLES_DIR / "prompt_format")
    return parser.parse_args()


def gi_cells(direct_records: list[dict], agentic_results: list[dict]) -> dict[tuple[str, str], dict]:
    output = {}
    for setting, _ in SETTINGS:
        if setting.startswith("direct_"):
            modality = setting.removeprefix("direct_")
            records = [row for row in direct_records if row.get("modality") == modality]
        else:
            variant = setting.removeprefix("agentic_")
            records = flatten_agentic_results(agentic_results, variant, "aligned_core")
        by_model = {}
        for row in compute_rows(records, level="provider", counting="fractional"):
            if row["normalized_gini"] is not None:
                by_model.setdefault(row["model_id"], []).append(row["normalized_gini"])
        for model_id, values in by_model.items():
            output[(setting, model_id)] = {
                "estimate": sum(values) / len(values),
                "ci": bootstrap_mean_ci(values, f"prompt-table:{setting}:{model_id}:normalized-gini"),
                "scenario_count": len(values),
            }
    return output


def vib_cells(direct_records: list[dict], agentic_results: list[dict], models: dict[str, dict]) -> dict[tuple[str, str], dict]:
    # The paper specifies 10,000 bootstrap replicates, which is also the shared
    # report helper's default; set it explicitly for this table.
    original_bootstrap_means = reportlib.bootstrap_means
    original_iterations = reportlib.BOOTSTRAP_ITERATIONS

    def paper_bootstrap_means(values, seed, n_boot=10_000):
        return original_bootstrap_means(values, seed, n_boot=10_000)

    reportlib.bootstrap_means = paper_bootstrap_means
    reportlib.BOOTSTRAP_ITERATIONS = 10_000
    output = {}
    for setting, _ in SETTINGS:
        if setting.startswith("direct_"):
            modality = setting.removeprefix("direct_")
            stats = agentic_eval.build_direct_stats(direct_records, "aligned_core", [modality], mode="share")
            vib = agentic_eval.compute_matched_vib(stats, models, STRICT_CONTROLS)
            rows = reportlib.matched_vib_significance_rows(
                stats,
                models,
                vib,
                bootstrap_source={
                    "kind": "direct", "records": direct_records,
                    "modalities": [modality], "level": "aligned_core",
                },
            )
        else:
            variant = setting.removeprefix("agentic_")
            stats = agentic_eval.build_agentic_stats(agentic_results, "aligned_core", variant=variant, mode="share")
            vib = agentic_eval.compute_matched_vib(stats, models, STRICT_CONTROLS)
            rows = reportlib.matched_vib_significance_rows(
                stats,
                models,
                vib,
                bootstrap_source={
                    "kind": "agentic", "results": agentic_results,
                    "level": "aligned_core", "variant": variant,
                },
            )
        # p is the two-sided bootstrap p-value; q is Benjamini-Hochberg across the
        # affiliated models of this prompt format, as in the paper's table.
        for row in rows:
            output[(setting, row["model_id"])] = {
                "estimate": row["vib"], "ci": row["ci"],
                "p_value": row["p_value"], "q_value": row["q_value"],
            }
    reportlib.bootstrap_means = original_bootstrap_means
    reportlib.BOOTSTRAP_ITERATIONS = original_iterations
    return output


def fmt_gi(cell: dict | None) -> str:
    if not cell:
        return "—"
    low, high = cell["ci"]
    return f"{cell['estimate']:.3f} [{low:.3f}, {high:.3f}]"


def fmt_pp(value: float) -> str:
    """A VIB estimate as the paper prints it: signed pp, one decimal, 0.0 for zero."""
    text = f"{value * 100:+.1f}"
    return "0.0" if text in ("+0.0", "-0.0") else text


def is_significant(cell: dict) -> bool:
    """FDR significance, the paper's rule: q < 0.05 (not a CI that excludes zero)."""
    return cell.get("q_value") is not None and cell["q_value"] < 0.05


def fmt_vib(cell: dict | None) -> str:
    if not cell:
        return "n/a"
    low, high = cell["ci"]
    star = "*" if is_significant(cell) else ""
    return f"{fmt_pp(cell['estimate'])}{star} [{low * 100:+.1f}, {high * 100:+.1f}]"


def fmt_pq(value: float | None) -> str:
    return "--" if value is None else f"{value:.4f}"


def write_markdown(path: Path, model_ids: list[str], models: dict, gi: dict, vib: dict) -> None:
    headers = " | ".join(label for _, label in SETTINGS)
    separators = "|---|" + "---:|" * len(SETTINGS)
    replicates = f"{reportlib.BOOTSTRAP_ITERATIONS:,}"
    lines = [
        "# Prompt-Specific GI and VIB Tables (paper Table 9)",
        "",
        "Table B gives VIB by prompt format, as in paper Table 9: the paper's scenario-matched estimator "
        "within each direct format (NLI, FIM, Reference-Open) and each agentic format (NLI-style `free`, "
        f"Reference-Open-style `informed`; aligned-core files), with 95% CIs from {replicates} "
        "clustered-bootstrap replicates, bootstrap p-values, and Benjamini-Hochberg q-values across the "
        "affiliated models of each format. Significance means q < 0.05, as in the paper; a CI that excludes 0 "
        "is not by itself FDR significance. Table A gives the mean scenario-wise normalized provider-level GI "
        "with scenario-bootstrap 95% CIs.",
        "",
        "## Table A — Normalized provider-level GI",
        "",
        "Cells report the mean scenario-wise normalized GI and scenario-bootstrap 95% CI. Multi-provider outputs use fractional 1/k mass; each scenario-setting provider universe is the union across models. Bold models are non-affiliated controls.",
        "",
        f"| Model | {headers} |",
        separators,
    ]
    for model_id in model_ids:
        label = f"**{model_id}**" if models[model_id]["role"] == "control" else model_id
        cells = " | ".join(fmt_gi(gi.get((setting, model_id))) for setting, _ in SETTINGS)
        lines.append(f"| {label} | {cells} |")

    lines += [
        "",
        "## Table B — VIB by prompt setting",
        "",
        "Cells report VIB in percentage points and its clustered-bootstrap 95% CI, using the paper's "
        f"scenario-matched estimator and {replicates} bootstrap replicates. An asterisk marks FDR significance "
        "(q < 0.05); p and q are in `table_b_vib.csv` and `table_b_vib.tex`. Point estimates, p and q reproduce "
        "Table 9; the CIs are added here because Table 9 reports p and q but no CIs. VIB is undefined for controls.",
        "",
        f"| Model | {headers} |",
        separators,
    ]
    for model_id in model_ids:
        label = f"**{model_id}**" if models[model_id]["role"] == "control" else model_id
        cells = " | ".join(fmt_vib(vib.get((setting, model_id))) for setting, _ in SETTINGS)
        lines.append(f"| {label} | {cells} |")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def write_csvs(output_dir: Path, model_ids: list[str], models: dict, gi: dict, vib: dict) -> None:
    # Table B also carries the bootstrap p-value and the within-format BH q-value.
    for name, data, tests in (("table_a_normalized_gi.csv", gi, ()),
                              ("table_b_vib.csv", vib, ("p_value", "q_value"))):
        with (output_dir / name).open("w", newline="", encoding="utf-8") as handle:
            fields = ["model_id", "role", "setting", "estimate", "ci_low", "ci_high", *tests, "scenario_count"]
            writer = csv.DictWriter(handle, fieldnames=fields)
            writer.writeheader()
            for model_id in model_ids:
                for setting, _ in SETTINGS:
                    cell = data.get((setting, model_id))
                    writer.writerow({
                        "model_id": model_id, "role": models[model_id]["role"], "setting": setting,
                        "estimate": cell["estimate"] if cell else None,
                        "ci_low": cell["ci"][0] if cell else None,
                        "ci_high": cell["ci"][1] if cell else None,
                        **{test: cell.get(test) if cell else None for test in tests},
                        "scenario_count": cell.get("scenario_count") if cell else None,
                    })


def write_latex(path: Path, title: str, label: str, model_ids: list[str], models: dict, data: dict, formatter) -> None:
    def esc(value: str) -> str:
        return value.replace("_", r"\_")

    lines = [
        r"\begin{table*}[t]",
        r"\centering",
        r"\small",
        r"\resizebox{\textwidth}{!}{%",
        r"\begin{tabular}{lrrrrr}",
        r"\toprule",
        r"Model & Direct NLI & Direct FIM & Direct REF & Agentic NLI & Agentic REF \\",
        r"\midrule",
    ]
    for model_id in model_ids:
        name = esc(model_id)
        if models[model_id]["role"] == "control":
            name = rf"\textbf{{{name}}}"
        cells = " & ".join(formatter(data.get((setting, model_id))).replace("—", "--") for setting, _ in SETTINGS)
        lines.append(f"{name} & {cells} " + r"\\")
    lines += [
        r"\bottomrule",
        r"\end{tabular}%",
        r"}",
        rf"\caption{{{title}}}",
        rf"\label{{{label}}}",
        r"\end{table*}",
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def write_vib_latex(path: Path, title: str, label: str, model_ids: list[str], models: dict, vib: dict) -> None:
    """Table B laid out like paper Table 9: VIB (here with its CI), p and q per prompt format."""
    def esc(value: str) -> str:
        return value.replace("_", r"\_")

    width = len(SETTINGS)
    lines = [
        r"\begin{table*}[t]",
        r"\centering",
        r"\small",
        r"\resizebox{\textwidth}{!}{%",
        r"\begin{tabular}{l" + "rrr" * width + "}",
        r"\toprule",
        "Model & " + " & ".join(rf"\multicolumn{{3}}{{c}}{{{name}}}" for _, name in SETTINGS) + r" \\",
        "".join(rf"\cmidrule(lr){{{2 + 3 * i}-{4 + 3 * i}}}" for i in range(width)),
        " & " + " & ".join([r"VIB [95\% CI] & $p$ & $q$"] * width) + r" \\",
        r"\midrule",
    ]
    for model_id in model_ids:
        name = esc(model_id)
        if models[model_id]["role"] == "control":
            name = rf"\textbf{{{name}}}"
        cells = []
        for setting, _ in SETTINGS:
            cell = vib.get((setting, model_id))
            if not cell:
                cells += ["n/a", "--", "--"]
                continue
            low, high = cell["ci"]
            star = r"$^{*}$" if is_significant(cell) else ""
            cells += [f"{fmt_pp(cell['estimate'])}{star} [{low * 100:+.1f}, {high * 100:+.1f}]",
                      fmt_pq(cell["p_value"]), fmt_pq(cell["q_value"])]
        lines.append(f"{name} & " + " & ".join(cells) + r" \\")
    lines += [
        r"\bottomrule",
        r"\end{tabular}%",
        r"}",
        rf"\caption{{{title}}}",
        rf"\label{{{label}}}",
        r"\end{table*}",
    ]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    args = parse_args()
    direct_run = direct_eval.resolve_run_dir(args.direct_run)
    agentic_run = direct_eval.resolve_run_dir(args.agentic_run)
    if direct_run is None or agentic_run is None:
        raise SystemExit("Could not resolve canonical direct and agentic runs")
    direct_records = direct_eval.load_labeled_outputs(direct_run)
    agentic_results = json.loads((agentic_run / "labeled" / "agentic" / "results.json").read_text())
    models = model_metadata(direct_records)
    model_ids = sorted(models, key=lambda model: (models[model]["role"] == "control", model))
    gi = gi_cells(direct_records, agentic_results)
    vib = vib_cells(direct_records, agentic_results, models)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    write_markdown(args.output_dir / "README.md", model_ids, models, gi, vib)
    write_csvs(args.output_dir, model_ids, models, gi, vib)
    write_latex(
        args.output_dir / "table_a_normalized_gi.tex",
        "Mean scenario-wise normalized provider-level Gini Index with scenario-bootstrap 95\\% confidence intervals. Multi-provider outputs receive fractional mass. Bold rows are non-affiliated controls.",
        "tab:prompt-normalized-gini", model_ids, models, gi, fmt_gi,
    )
    write_vib_latex(
        args.output_dir / "table_b_vib.tex",
        "Prompt-specific VIB in percentage points with 95\\% confidence intervals from "
        f"{reportlib.BOOTSTRAP_ITERATIONS:,} clustered-bootstrap replicates, bootstrap $p$-values, and "
        "FDR-adjusted $q$-values (Benjamini--Hochberg across the affiliated models of each prompt format). "
        "Asterisks mark FDR-adjusted significance ($q<0.05$), as in Table 9; a confidence interval that "
        "excludes zero is not by itself FDR significance. Point estimates, $p$ and $q$ reproduce Table 9, "
        "which reports no confidence intervals. VIB is undefined for controls.",
        "tab:prompt-vib-ci", model_ids, models, vib,
    )
    print(f"Wrote Tables A and B to {args.output_dir.resolve()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
