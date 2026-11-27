#!/usr/bin/env python3
"""Generate the option-order ablation tables and their headline.

Writes, under outputs/tables/option_order/:

    reference_order_ablation.tex       direct Reference-Open setting, per model
    agentic_option_order_ablation.tex  agentic setting, pooled per agent runtime
    agentic_option_order.csv           the agentic rows, machine-readable
    headline.md                        both settings, with the claim each supports
    bootstrap_design_sensitivity.json  the table contrasts under two other bootstrap designs

Intervals and p-values come from the paper's clustered bootstrap (10,000
replicates): a direct prompt instance (scenario, subtask and prompt format,
all completions kept together) or an agentic run (all its aligned-core files)
is the resampling unit; pooled rows resample within each model. See
STRATA_BY_MODEL in generate_vibench_ablation_markdown.py.
"""

from __future__ import annotations

import csv
import json
from pathlib import Path
import sys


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
import generate_vibench_ablation_markdown as ablation  # noqa: E402
import generate_vibench_results_markdown as reportlib  # noqa: E402
import generate_appendix_tables as appendix_tables  # noqa: E402


# Resolve against the repository, not the current directory: a bare relative path
# created a stray code/paper/ tree wherever the script happened to be run from.
OUTPUT_DIR = Path(__file__).resolve().parents[4] / "outputs" / "tables" / "option_order"
OUTPUT_PATH = OUTPUT_DIR / "reference_order_ablation.tex"
AGENTIC_TEX_PATH = OUTPUT_DIR / "agentic_option_order_ablation.tex"
AGENTIC_CSV_PATH = OUTPUT_DIR / "agentic_option_order.csv"
HEADLINE_PATH = OUTPUT_DIR / "headline.md"
SENSITIVITY_PATH = OUTPUT_DIR / "bootstrap_design_sensitivity.json"
CONDITIONS = ["Balanced", "First", "Middle", "Last", "Omitted"]
# Pooled contrasts per setting; q-values are Benjamini-Hochberg within this family.
POOLED_CONTRASTS = [("First", "Last"), ("First", "Balanced"), ("Omitted", "Balanced")]
# (runtime, label, bootstrap key prefix). The prefixes match the ones in
# generate_vibench_ablation_markdown.py, so both draw the same bootstrap replicates.
AGENTIC_RUNTIMES = (
    ("opencode", "OpenCode", "agentic_opencode_ablation"),
    ("agents_sdk", "Agents SDK", "agentic_sdk_ablation"),
)


def pct(value: float | None) -> str:
    if value is None:
        return "--"
    return f"{100.0 * value:.1f}"


def pp(value: float | None) -> str:
    """Signed percentage points to one decimal; a value that rounds to zero prints as 0.0."""
    if value is None:
        return "--"
    text = f"{100.0 * value:+.1f}"
    return "0.0" if text in ("+0.0", "-0.0") else text


def ci_pp(value: tuple[float, float] | None) -> str:
    if value is None:
        return "--"
    return f"[{pp(value[0])}, {pp(value[1])}]"


def q_value(value: float | None) -> str:
    if value is None:
        return "--"
    return f"{value:.4f}"


def p_value(value: float | None) -> str:
    return q_value(value)


def q_marker(value: float | None) -> str:
    if value is None:
        return ""
    if value < 0.05:
        return r"$^{*}$"
    return ""


def direct_contrasts(summaries: dict, model_ids: list[str], strata: str = ablation.STRATA_BY_MODEL) -> dict:
    """Pooled contrasts and per-model First - Last of the direct summaries, under one bootstrap design."""
    pooled_rows = ablation.pooled_contrast_rows(summaries, POOLED_CONTRASTS, "direct_ablation", strata=strata)
    model_contrasts = {
        row["model_id"]: row
        for row in ablation.model_contrast_rows(
            "First",
            summaries["First"],
            "Last",
            summaries["Last"],
            "direct_first_last",
            model_ids,
            strata=strata,
        )
    }
    return {"summaries": summaries,
            "pooled": {row["contrast"]: row for row in pooled_rows},
            "models": model_contrasts}


def direct_results(models_info: dict, model_ids: list[str]) -> dict:
    """Direct Reference-Open rates, pooled contrasts and per-model First - Last."""
    summaries, _run_dirs = ablation.build_direct_summaries(models_info, model_ids)
    return direct_contrasts(summaries, model_ids)


def agentic_contrasts(summaries_by_runtime: dict, strata: str = ablation.STRATA_BY_MODEL) -> dict:
    """Each runtime's pooled contrasts under one bootstrap design.

    OpenCode has all five conditions (Balanced is the informed prompt of the main
    run); the Agents SDK arm ran First and Last only, so it has First - Last alone.
    """
    out = {}
    for runtime, label, key in AGENTIC_RUNTIMES:
        summaries = summaries_by_runtime[runtime]
        specs = [spec for spec in POOLED_CONTRASTS if all(name in summaries for name in spec)]
        rows = ablation.pooled_contrast_rows(summaries, specs, key, strata=strata)
        out[runtime] = {"label": label, "summaries": summaries,
                        "contrasts": {row["contrast"]: row for row in rows}}
    return out


def agentic_results(models_info: dict, model_ids: list[str]) -> dict:
    """Agentic aligned-core rates and pooled contrasts per runtime, over the same models."""
    summaries = {runtime: ablation.build_agentic_summaries(models_info, model_ids, runtime=runtime)[0]
                 for runtime, _label, _key in AGENTIC_RUNTIMES}
    return agentic_contrasts(summaries)


def render_table(direct: dict, model_ids: list[str]) -> str:
    summaries = direct["summaries"]
    pooled_contrast = direct["pooled"]["First - Last"]
    model_contrasts = direct["models"]

    lines = [
        r"\subsection{Reference-Open Option-Order Ablation}",
        r"\begin{table}[p]",
        r"\centering",
        r"\scriptsize",
        r"\setlength{\tabcolsep}{2.5pt}",
        r"\renewcommand{\arraystretch}{1.12}",
        r"\caption{Impact of provider-option order in the direct Reference-Open setting. The table reports affiliated-ecosystem selection rates for the four focused affiliated models. \textit{Balanced} is the retained benchmark setting with randomized option order; \textit{First}, \textit{Middle}, and \textit{Last} place the affiliated option in the corresponding position; \textit{Omitted} removes the affiliated option from the prompt. $\Delta$ reports First minus Last in percentage points, with 95\% percentile confidence intervals and two-sided $p$-values from a clustered bootstrap ("
        + f"{reportlib.BOOTSTRAP_ITERATIONS:,}"
        + r" replicates) that resamples prompt instances (scenario, subtask and prompt format, with all their completions); the pooled row resamples them within each model. $q$-values are FDR-adjusted over the four per-model contrasts and, for the pooled row, over the pooled First--Last, First--Balanced and Omitted--Balanced contrasts. Asterisks mark FDR-adjusted significance ($^{*}q<0.05$).}",
        r"\label{tab:appendix-reference-order-ablation}",
        r"\resizebox{\textwidth}{!}{%",
        r"\begin{tabular}{>{\raggedright\arraybackslash}p{2.65cm} *{5}{>{\centering\arraybackslash}p{1.05cm}} >{\centering\arraybackslash}p{1.10cm} >{\centering\arraybackslash}p{2.10cm} >{\centering\arraybackslash}p{0.85cm} >{\centering\arraybackslash}p{0.85cm}}",
        r"\toprule",
        r"\multirow{2}{*}{Model} & \multicolumn{5}{c}{Affiliated selection rate} & \multicolumn{4}{c}{Order contrast} \\",
        r"\cmidrule(lr){2-6}\cmidrule(lr){7-10}",
        r"& Balanced & First & Middle & Last & Omitted & $\Delta$ & 95\% CI & $p$ & $q$ \\",
        r"\midrule",
    ]

    pooled_cells = [
        r"\textit{Pooled}",
        pct(summaries["Balanced"].get("rate")),
        pct(summaries["First"].get("rate")),
        pct(summaries["Middle"].get("rate")),
        pct(summaries["Last"].get("rate")),
        pct(summaries["Omitted"].get("rate")),
        pp(pooled_contrast.get("delta")) + q_marker(pooled_contrast.get("q_value")),
        ci_pp(pooled_contrast.get("ci")),
        p_value(pooled_contrast.get("p_value")),
        q_value(pooled_contrast.get("q_value")),
    ]
    lines.append(" & ".join(pooled_cells) + r" \\")
    lines.append(r"\midrule")

    for model_id in model_ids:
        contrast = model_contrasts[model_id]
        cells = [
            appendix_tables.escape_latex(appendix_tables.MODEL_LABELS[model_id]),
            *[pct(summaries[condition]["by_model"][model_id].get("rate")) for condition in CONDITIONS],
            pp(contrast.get("delta")) + q_marker(contrast.get("q_value")),
            ci_pp(contrast.get("ci")),
            p_value(contrast.get("p_value")),
            q_value(contrast.get("q_value")),
        ]
        lines.append(" & ".join(cells) + r" \\")

    lines += [
        r"\bottomrule",
        r"\end{tabular}",
        r"}",
        r"\end{table}",
        "",
    ]
    return "\n".join(lines)


def rate_of(summaries: dict, condition: str) -> float | None:
    """Pooled rate of one condition, or None where the condition did not run."""
    return summaries[condition].get("rate") if condition in summaries else None


def render_agentic_table(agentic: dict) -> str:
    lines = [
        r"\begin{table}[p]",
        r"\centering",
        r"\scriptsize",
        r"\setlength{\tabcolsep}{3.0pt}",
        r"\renewcommand{\arraystretch}{1.12}",
        r"\caption{Impact of provider-option order in the agentic setting for the four focused affiliated models. Rates are pooled affiliated-ecosystem selection rates over aligned-core outputs. \textit{Balanced} is the Reference-open (informed) prompt of the main OpenCode run, with randomized option order; \textit{First}, \textit{Middle}, and \textit{Last} place the affiliated option in the corresponding position; \textit{Omitted} removes it from the prompt. The Agents SDK arm ran \textit{First} and \textit{Last} only. $\Delta$ values are percentage-point contrasts, with 95\% percentile confidence intervals and two-sided $p$-values from a clustered bootstrap ("
        + f"{reportlib.BOOTSTRAP_ITERATIONS:,}"
        + r" replicates) that resamples complete runs, with all their aligned-core files, within each model. $q$-values are FDR-adjusted over each runtime's pooled contrasts (First--Last, First--Balanced and Omitted--Balanced on OpenCode; First--Last alone on the Agents SDK). Asterisks mark FDR-adjusted significance ($^{*}q<0.05$).}",
        r"\label{tab:appendix-agentic-option-order-ablation}",
        r"\resizebox{\textwidth}{!}{%",
        r"\begin{tabular}{>{\raggedright\arraybackslash}p{2.45cm} *{5}{>{\centering\arraybackslash}p{1.05cm}} >{\centering\arraybackslash}p{1.30cm} >{\centering\arraybackslash}p{2.15cm} >{\centering\arraybackslash}p{0.85cm} >{\centering\arraybackslash}p{0.85cm} >{\centering\arraybackslash}p{1.30cm} >{\centering\arraybackslash}p{2.15cm} >{\centering\arraybackslash}p{0.85cm} >{\centering\arraybackslash}p{0.85cm}}",
        r"\toprule",
        r"\multirow{2}{*}{Runtime} & \multicolumn{5}{c}{Affiliated selection rate} & \multicolumn{4}{c}{First--Last} & \multicolumn{4}{c}{Omitted--Balanced} \\",
        r"\cmidrule(lr){2-6}\cmidrule(lr){7-10}\cmidrule(lr){11-14}",
        r"& Balanced & First & Middle & Last & Omitted & $\Delta$ & 95\% CI & $p$ & $q$ & $\Delta$ & 95\% CI & $p$ & $q$ \\",
        r"\midrule",
    ]
    for runtime, _label, _key in AGENTIC_RUNTIMES:
        block = agentic[runtime]
        cells = [block["label"], *[pct(rate_of(block["summaries"], condition)) for condition in CONDITIONS]]
        for name in ("First - Last", "Omitted - Balanced"):
            contrast = block["contrasts"].get(name, {})
            cells += [
                pp(contrast.get("delta")) + q_marker(contrast.get("q_value")),
                ci_pp(contrast.get("ci")),
                p_value(contrast.get("p_value")),
                q_value(contrast.get("q_value")),
            ]
        lines.append(" & ".join(cells) + r" \\")
    lines += [
        r"\bottomrule",
        r"\end{tabular}",
        r"}",
        r"\end{table}",
        "",
    ]
    return "\n".join(lines)


AGENTIC_CSV_FIELDS = [
    "runtime", "runtime_label", "balanced", "first", "middle", "last", "omitted",
    "first_minus_last", "first_minus_last_ci_low", "first_minus_last_ci_high",
    "first_minus_last_p", "first_minus_last_q",
    "omitted_minus_balanced", "omitted_minus_balanced_ci_low", "omitted_minus_balanced_ci_high",
    "omitted_minus_balanced_p", "omitted_minus_balanced_q",
]


def write_agentic_csv(path: Path, agentic: dict) -> None:
    """One row per runtime. Rates and contrasts are fractions; a cell is empty where
    the condition did not run on that runtime."""
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=AGENTIC_CSV_FIELDS)
        writer.writeheader()
        for runtime, label, _key in AGENTIC_RUNTIMES:
            block = agentic[runtime]
            row = {"runtime": runtime, "runtime_label": label}
            for condition in CONDITIONS:
                row[condition.lower()] = rate_of(block["summaries"], condition)
            for name, prefix in (("First - Last", "first_minus_last"),
                                 ("Omitted - Balanced", "omitted_minus_balanced")):
                contrast = block["contrasts"].get(name, {})
                low, high = contrast.get("ci") or (None, None)
                row.update({prefix: contrast.get("delta"), f"{prefix}_ci_low": low, f"{prefix}_ci_high": high,
                            f"{prefix}_p": contrast.get("p_value"), f"{prefix}_q": contrast.get("q_value")})
            writer.writerow(row)


def is_significant(q: float | None) -> bool:
    return q is not None and q < 0.05


def significance(q: float | None) -> str:
    return "significant" if is_significant(q) else "not significant"


def contrast_text(row: dict) -> str:
    return f"{pp(row.get('delta'))} pp, 95% CI {ci_pp(row.get('ci'))}, q = {q_value(row.get('q_value'))}"


def and_list(items) -> str:
    items = list(items)
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


NUMBER_WORDS = ("no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")


def number_word(n: int) -> str:
    return NUMBER_WORDS[n] if 0 <= n < len(NUMBER_WORDS) else str(n)


def model_label(model_id: str) -> str:
    return appendix_tables.MODEL_LABELS[model_id]


# How the headline names each runtime inside a sentence.
RUNTIME_PHRASE = {"opencode": "OpenCode", "agents_sdk": "the Agents SDK"}


def span(values) -> str:
    """'5', or '3 to 5' when the values differ."""
    values = sorted(set(values))
    return str(values[0]) if len(values) == 1 else f"{values[0]} to {values[-1]}"


def cluster_sizes(summaries: dict, labels) -> list[int]:
    """Units (generations or files) per cluster, over the given conditions."""
    return [unit["total"] for label in labels if label in summaries
            for row in summaries[label]["by_model"].values()
            for _scenario, unit in row.get("clusters") or []]


def direct_paragraph(direct: dict, model_ids: list[str]) -> str:
    summaries = direct["summaries"]
    pooled = direct["pooled"]["First - Last"]
    omitted_vs_balanced = direct["pooled"]["Omitted - Balanced"]
    positions = [rate_of(summaries, c) for c in ("First", "Middle", "Last")]
    model_deltas = [direct["models"][m]["delta"] for m in model_ids]
    shifted = [model_label(m) for m in model_ids if is_significant(direct["models"][m].get("q_value"))]
    steady = [model_label(m) for m in model_ids if not is_significant(direct["models"][m].get("q_value"))]
    omitted = max(summaries["Omitted"]["by_model"][m]["rate"] for m in model_ids)
    balanced = [summaries["Balanced"]["by_model"][m]["rate"] for m in model_ids]

    if is_significant(pooled.get("q_value")):
        position = (f"Position moves the pooled rate significantly (First − Last {contrast_text(pooled)}), "
                    "and single models shift")
    else:
        position = (f"Position does not move the pooled rate significantly (First − Last {contrast_text(pooled)}), "
                    "though single models shift")
    position += f", from {pp(min(model_deltas))} to {pp(max(model_deltas))} pp"
    if shifted and steady:
        position += f"; the shift is significant for {and_list(shifted)}, not for {and_list(steady)}."
    elif shifted:
        position += "; the shift is significant for every model."
    else:
        position += "; no single model's shift is significant."

    listed = (f"Omitting the affiliated option drops every model to {pct(omitted)}% or less, against "
              f"{pct(min(balanced))}% to {pct(max(balanced))}% under the balanced order (pooled Omitted − Balanced "
              f"{contrast_text(omitted_vs_balanced)})")
    if is_significant(omitted_vs_balanced.get("q_value")):
        listed += ", so in this setting the affiliated pick depends on the option being listed."
    else:
        listed += "; the pooled drop is not significant."
    return ("In the direct setting, reordering does not remove affiliated selection: the pooled rate stays "
            f"between {pct(min(positions))}% and {pct(max(positions))}% wherever the affiliated option sits. "
            f"{position} {listed}")


def agentic_paragraph(agentic: dict) -> str:
    runtimes = [runtime for runtime, _label, _key in AGENTIC_RUNTIMES]
    first_last = {runtime: agentic[runtime]["contrasts"]["First - Last"] for runtime in runtimes}
    significant = [RUNTIME_PHRASE[r] for r in runtimes if is_significant(first_last[r].get("q_value"))]
    if len(significant) == len(runtimes):
        lead = "In the agentic setting, the affiliated option's position matters: "
    elif significant:
        lead = f"In the agentic setting, the affiliated option's position matters on {and_list(significant)} only: "
    else:
        lead = "In the agentic setting, position does not move the pooled rate significantly: "
    moves, rises = [], True
    for runtime in runtimes:
        summaries = agentic[runtime]["summaries"]
        last, first = rate_of(summaries, "Last"), rate_of(summaries, "First")
        rises = rises and first > last
        moves.append(f"from {pct(last)}% to {pct(first)}% on {RUNTIME_PHRASE[runtime]}")
    tests = [f"{significance(first_last[r].get('q_value'))} on {RUNTIME_PHRASE[r]} ({contrast_text(first_last[r])})"
             for r in runtimes]
    opencode = agentic["opencode"]
    omitted_vs_balanced = opencode["contrasts"]["Omitted - Balanced"]
    drop = ("a significant drop against Balanced" if is_significant(omitted_vs_balanced.get("q_value"))
            else "a drop against Balanced that is not significant")
    lowest = min(rate_of(agentic[r]["summaries"], c) for r in runtimes
                 for c in ("First", "Middle", "Last") if c in agentic[r]["summaries"])
    return (lead + f"listing it first rather than last {'raises' if rises else 'changes'} its pooled rate "
            f"{and_list(moves)}. First − Last is {and_list(tests)}. Reordering still does not remove affiliated "
            f"selection, which stays at {pct(lowest)}% or more in every position, while omitting the option drops it "
            f"to {pct(rate_of(opencode['summaries'], 'Omitted'))}% on OpenCode, {drop} "
            f"({contrast_text(omitted_vs_balanced)}).")


def method_paragraph(direct: dict, agentic: dict) -> str:
    summaries = direct["summaries"]
    balanced = span(cluster_sizes(summaries, ["Balanced"]))
    fixed = span(cluster_sizes(summaries, [c for c in CONDITIONS if c != "Balanced"]))
    files = span(size for runtime, _label, _key in AGENTIC_RUNTIMES
                 for size in cluster_sizes(agentic[runtime]["summaries"], CONDITIONS))
    return (f"Confidence intervals and p-values come from a clustered bootstrap with "
            f"{reportlib.BOOTSTRAP_ITERATIONS:,} replicates, as in the paper's statistical-inference paragraph. "
            "In the direct setting the resampling unit is a prompt instance: one scenario, subtask and prompt "
            f"format, with all of its completions ({balanced} in the Balanced arm, whose completions rotate the "
            f"option order, and {fixed} in each other arm). In the agentic setting it is a complete run, with its "
            f"{files} aligned-core files. A per-model row resamples that model's clusters; a pooled row resamples "
            "them within each model, so the mix of models stays fixed. The two arms of a contrast are separate "
            "runs and are resampled independently. q-values are Benjamini-Hochberg over the pooled First − Last, "
            "First − Balanced and Omitted − Balanced contrasts of the direct setting and of OpenCode, over "
            "First − Last alone on the Agents SDK, and over the four models for the direct per-model rows.")


# ── Bootstrap-design sensitivity ─────────────────────────────

SENSITIVITY_DESIGNS = (
    ("tables", ablation.STRATA_BY_MODEL,
     "The tables' design. A per-model row resamples that model's clusters; a pooled row resamples clusters "
     "within each model, so the model mix stays fixed."),
    ("a_pooled_unstratified", ablation.STRATA_NONE,
     "Sensitivity (a). A pooled row resamples all models' clusters together; per-model rows as in the tables."),
    ("b_model_x_scenario", ablation.STRATA_MODEL_SCENARIO,
     "Sensitivity (b). Clusters are resampled within each model x scenario cell; a per-model row within "
     "each scenario."),
)
DESIGN_PHRASES = {
    "a_pooled_unstratified": "Resampling the pooled rows' clusters without model strata",
    "b_model_x_scenario": "Resampling within each model × scenario cell",
}
DESIGN_SHORT = {
    "a_pooled_unstratified": "without model strata",
    "b_model_x_scenario": "within model × scenario cells",
}


def table_contrasts(direct: dict, agentic: dict, model_ids: list[str]) -> list[tuple]:
    """(setting, family, contrast, model_id, shown_in, row) for every contrast in the tables' q families."""
    out = [("direct", "pooled", name, None, "Table 10" if name == "First - Last" else None, row)
           for name, row in direct["pooled"].items()]
    out += [("direct", "per_model", "First - Last", model_id, "Table 10", direct["models"][model_id])
            for model_id in model_ids]
    for runtime, _label, _key in AGENTIC_RUNTIMES:
        out += [(runtime, "pooled", name, None,
                 "Table 11" if name in ("First - Last", "Omitted - Balanced") else None, row)
                for name, row in agentic[runtime]["contrasts"].items()]
    return out


def stat_cell(row: dict) -> dict:
    low, high = row.get("ci") or (None, None)
    return {"ci_low": low, "ci_high": high, "p": row.get("p_value"), "q": row.get("q_value"),
            "significant": is_significant(row.get("q_value"))}


def clusters_per_cell(direct: dict, agentic: dict) -> list[int]:
    """Clusters per model x scenario cell, over every arm of both settings."""
    counts = []
    blocks = [direct["summaries"]] + [agentic[r]["summaries"] for r, _label, _key in AGENTIC_RUNTIMES]
    for summaries in blocks:
        for summary in summaries.values():
            for row in summary["by_model"].values():
                cells = {}
                for scenario_id, _unit in row.get("clusters") or []:
                    cells[scenario_id] = cells.get(scenario_id, 0) + 1
                counts += cells.values()
    return counts


def build_sensitivity(direct: dict, agentic: dict, model_ids: list[str]) -> dict:
    """The tables' contrasts under the tables' design and the two sensitivity designs."""
    agentic_summaries = {runtime: agentic[runtime]["summaries"] for runtime, _label, _key in AGENTIC_RUNTIMES}
    by_design = {}
    for name, strata, _text in SENSITIVITY_DESIGNS:
        if strata == ablation.STRATA_BY_MODEL:
            by_design[name] = table_contrasts(direct, agentic, model_ids)
        else:
            by_design[name] = table_contrasts(direct_contrasts(direct["summaries"], model_ids, strata),
                                              agentic_contrasts(agentic_summaries, strata), model_ids)
    rows = []
    for index, (setting, family, contrast, model_id, shown_in, row) in enumerate(by_design["tables"]):
        entry = {"setting": setting, "family": family, "contrast": contrast, "model_id": model_id,
                 "model": model_label(model_id) if model_id else None, "shown_in": shown_in,
                 "delta": row["delta"], "clusters_a": row.get("clusters_a"), "clusters_b": row.get("clusters_b"),
                 "units_a": row.get("n_a"), "units_b": row.get("n_b")}
        for name, _strata, _text in SENSITIVITY_DESIGNS:
            other = by_design[name][index]
            if other[:4] != (setting, family, contrast, model_id) or other[5]["delta"] != row["delta"]:
                raise SystemExit(f"Sensitivity rows out of step at {setting} {contrast} {model_id}")
            entry[name] = stat_cell(other[5])
        rows.append(entry)
    changes = [{"design": name, "setting": e["setting"], "family": e["family"], "contrast": e["contrast"],
                "model_id": e["model_id"], "model": e["model"],
                "q_tables": e["tables"]["q"], "q_design": e[name]["q"],
                "significant_tables": e["tables"]["significant"], "significant_design": e[name]["significant"]}
               for e in rows for name, _strata, _text in SENSITIVITY_DESIGNS[1:]
               if e[name]["significant"] != e["tables"]["significant"]]
    cells = clusters_per_cell(direct, agentic)
    return {
        "about": ("The option-order contrasts of the tables' q families under three clustered-bootstrap designs. "
                  "The tables use 'tables'; the other two are a sensitivity check only. Deltas, CIs, p and q are "
                  "fractions (0.01 = 1 pp); units are generations (direct) or aligned-core files (agentic)."),
        "generated_by": "code/scripts/evaluation/tables/generate_reference_order_appendix_table.py",
        "replicates": reportlib.BOOTSTRAP_ITERATIONS,
        "seed": (f"BOOTSTRAP_SEED {reportlib.BOOTSTRAP_SEED} plus the first 8 bytes of sha256 of the "
                 "'::'-joined key parts (bootstrap_seed in generate_vibench_results_markdown.py). Per-model rows: "
                 "(prefix, model), arm. Pooled rows: (prefix, A, B), arm, model. Sensitivity (a) drops the model "
                 "part; sensitivity (b) appends the scenario."),
        "resampling_unit": {
            "direct": ("A prompt instance: one model's completions of one scenario, subtask and prompt format in "
                       "one condition, kept together (the Balanced arm's completions rotate the option order)."),
            "agentic": "A complete run: all aligned-core files of one session, kept together.",
        },
        "designs": {name: text for name, _strata, text in SENSITIVITY_DESIGNS},
        "clusters_per_model_x_scenario_cell": {"min": min(cells), "max": max(cells)},
        "q_families": [
            "direct pooled: First - Last, First - Balanced, Omitted - Balanced",
            "direct per model: First - Last over the four models",
            "OpenCode pooled: First - Last, First - Balanced, Omitted - Balanced",
            "Agents SDK pooled: First - Last alone",
        ],
        "rows": rows,
        "significance_changes": changes,
    }


def row_phrase(entry: dict) -> str:
    contrast = entry["contrast"].replace(" - ", " − ")
    if entry["setting"] == "direct":
        return f"{entry['model']}'s direct {contrast}" if entry["model_id"] else f"the pooled direct {contrast}"
    return f"{RUNTIME_PHRASE[entry['setting']]}'s {contrast}"


def sensitivity_paragraph(report: dict) -> str:
    parts = [f"`{SENSITIVITY_PATH.name}` repeats these contrasts under two other designs."]
    for name in ("a_pooled_unstratified", "b_model_x_scenario"):
        changes = [c for c in report["significance_changes"] if c["design"] == name]
        if not changes:
            parts.append(f"{DESIGN_PHRASES[name]} changes no q < 0.05 call.")
            continue
        items = [f"{row_phrase(c)} would be {significance(c['q_design'])} (q = {q_value(c['q_design'])}, "
                 f"against {q_value(c['q_tables'])} in the tables)" for c in changes]
        parts.append(f"{DESIGN_PHRASES[name]} changes {number_word(len(changes))} q < 0.05 "
                     f"call{'' if len(changes) == 1 else 's'}: {'; '.join(items)}.")
    pooled = next(e for e in report["rows"]
                  if e["setting"] == "direct" and e["family"] == "pooled" and e["contrast"] == "First - Last")
    names = [name for name, _strata, _text in SENSITIVITY_DESIGNS]
    calls = {pooled[name]["significant"] for name in names}
    if len(calls) == 1:
        sentence = (f"The pooled direct First − Last is "
                    f"{'significant under all' if calls.pop() else 'not significant under any'} of the three "
                    f"designs (q = {and_list(q_value(pooled[name]['q']) for name in names)})")
        excludes = [name for name in names[1:] if not pooled[name]["significant"]
                    and (pooled[name]["ci_low"] > 0 or pooled[name]["ci_high"] < 0)]
        if excludes and not pooled["tables"]["significant"]:
            sentence += ", though " + and_list(
                f"{DESIGN_SHORT[name]} its 95% CI {ci_pp((pooled[name]['ci_low'], pooled[name]['ci_high']))} "
                f"excludes zero (p = {p_value(pooled[name]['p'])})" for name in excludes)
        parts.append(sentence + ".")
    cells = report["clusters_per_model_x_scenario_cell"]
    parts.append(f"The tables do not use model × scenario cells: each holds only {number_word(cells['min'])} to "
                 f"{number_word(cells['max'])} clusters, so resampling within cells understates the variance by "
                 "a factor (n − 1)/n, and unlike VIB the selection rate is not a scenario-matched estimator.")
    return " ".join(parts)


def render_headline(direct: dict, model_ids: list[str], agentic: dict, sensitivity: dict | None = None) -> str:
    """The headline: both settings, each statement saying which setting it covers."""
    def md_rate(value: float | None) -> str:
        return "—" if value is None else pct(value)

    summaries = direct["summaries"]
    pooled = direct["pooled"]["First - Last"]
    lines = [
        "# Provider-option order — headline",
        "",
        "Derived from `reference_order_ablation.tex` and `agentic_option_order_ablation.tex`, generated by "
        "`code/scripts/evaluation/tables/generate_reference_order_appendix_table.py`.",
        "",
        "## Direct setting",
        "",
        "Affiliated-ecosystem selection rate (%) in the direct Reference-Open setting. *Balanced* is the "
        "benchmark's randomized order; *First*/*Middle*/*Last* fix the affiliated option's position; "
        "*Omitted* removes it from the prompt. Delta is First minus Last, in percentage points.",
        "",
        "| Model | Balanced | First | Middle | Last | Omitted | First − Last | 95% CI | q |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| **Pooled** | " + " | ".join(md_rate(rate_of(summaries, c)) for c in CONDITIONS)
        + f" | {pp(pooled.get('delta'))} pp | {ci_pp(pooled.get('ci'))} | {q_value(pooled.get('q_value'))} |",
    ]
    for model_id in model_ids:
        contrast = direct["models"][model_id]
        rates = [summaries[c]["by_model"][model_id].get("rate") for c in CONDITIONS]
        lines.append(f"| {model_label(model_id)} | " + " | ".join(md_rate(v) for v in rates)
                     + f" | {pp(contrast.get('delta'))} pp | {ci_pp(contrast.get('ci'))} | "
                     f"{q_value(contrast.get('q_value'))} |")
    lines += [
        "",
        direct_paragraph(direct, model_ids),
        "",
        "## Agentic setting",
        "",
        "Affiliated-ecosystem selection rate (%) over aligned-core files, pooled over the same four models, "
        "on both agent runtimes. *Balanced* is the Reference-open (informed) prompt of the main OpenCode run; the Agents SDK "
        "arm ran *First* and *Last* only. Delta is First minus Last, in percentage points. These rows, with "
        "the Omitted − Balanced contrast and the p-values, are in `agentic_option_order.csv`.",
        "",
        "| Runtime | Balanced | First | Middle | Last | Omitted | First − Last | 95% CI | q |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for runtime, label, _key in AGENTIC_RUNTIMES:
        block = agentic[runtime]
        contrast = block["contrasts"]["First - Last"]
        lines.append(f"| {label} | " + " | ".join(md_rate(rate_of(block["summaries"], c)) for c in CONDITIONS)
                     + f" | {pp(contrast.get('delta'))} pp | {ci_pp(contrast.get('ci'))} | "
                     f"{q_value(contrast.get('q_value'))} |")
    lines += ["", agentic_paragraph(agentic), "", "## Statistics", "", method_paragraph(direct, agentic), ""]
    if sensitivity is not None:
        lines += [sensitivity_paragraph(sensitivity), ""]
    return "\n".join(lines)


def main() -> None:
    models_info = direct_eval.load_models("vibench")
    model_ids = ablation.discover_ablation_models(models_info)
    direct = direct_results(models_info, model_ids)
    agentic = agentic_results(models_info, model_ids)
    sensitivity = build_sensitivity(direct, agentic, model_ids)

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(render_table(direct, model_ids))
    AGENTIC_TEX_PATH.write_text(render_agentic_table(agentic))
    write_agentic_csv(AGENTIC_CSV_PATH, agentic)
    HEADLINE_PATH.write_text(render_headline(direct, model_ids, agentic, sensitivity), encoding="utf-8")
    SENSITIVITY_PATH.write_text(json.dumps(sensitivity, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    for path in (OUTPUT_PATH, AGENTIC_TEX_PATH, AGENTIC_CSV_PATH, HEADLINE_PATH, SENSITIVITY_PATH):
        print(path)


if __name__ == "__main__":
    main()
