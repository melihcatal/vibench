#!/usr/bin/env python3
"""Control persistence for the cascade tables: Table 7's matched columns and the matched comparison.

Writes, under outputs/tables/cascade/ (next to generate_cascade_table.py's files):

    rq3_cascade_controls.tex  paper Table 7: rq3_cascade.tex with three more
                              columns, the model's matched cells and its and the
                              controls' persistence in them; every other cell
                              is unchanged
    rq3_cascade_matched.tex   paper Table 16: each affiliated model against the
                              controls within matched cells, with run-clustered
                              bootstrap CIs, p- and q-values for the difference
    cascade_controls.csv      one row per Table 7 model, unrounded, with the
                              control cascade (not printed in the paper)
    cascade_controls.json     the same rows with per-control and per-cell detail
                              and the inference settings

Persistence of ecosystem e in one run is Table 7's: the mean share of e over the
run's downstream files I1-I4 (a file naming k ecosystems counts 1/k towards
each), in a run whose anchor file A1 is in e (generate_cascade_table's
session_values). The controls are the registry's strict controls (DeepSeek
V3.2, Mistral Large 3, Grok 4.1 Fast). Over the labeled sessions of the main
OpenCode run:

  control cascade  for ecosystem e: each control's mean persistence of e over
                   all its runs whose A1 is in e (every scenario, both prompt
                   variants), averaged over the three controls with equal
                   weights, the paper's control-baseline rule. It is undefined
                   when a control never anchors in e. CSV and JSON only (the
                   paper compares within matched cells instead); they also give
                   each control's value and the rate pooled over their runs.
  matched cells    for affiliated model m with ecosystem e: the (scenario, prompt
                   variant) cells in which m and each of the three controls have
                   at least one run whose A1 is in e.
  matched rates    affiliated: the mean persistence of m's runs in the matched
                   cells. Controls: in each cell the unweighted mean of the three
                   controls' mean persistence there, averaged over the cells with
                   the weights n_m,cell / n_m (m's matched runs), as the VIB
                   estimator weights scenarios. Difference: affiliated - controls.
  95% CI, p        the package's matched-VIB bootstrap (generate_vibench_results_
                   markdown.bootstrap_matched_vib_from_maps) with cells in place of
                   scenarios: within every matched cell, the runs of m and of each
                   control are resampled independently and the cell weights stay
                   fixed; 10,000 replicates; the seeds are bootstrap_seed(
                   "matched_cascade", m, scenario, variant, "model" | control).
                   p is the two-sided empirical bootstrap p-value against a zero
                   difference, from the same replicates.
  q                Benjamini-Hochberg over the models with at least one matched
                   cell.

The CI of the control cascade (CSV and JSON only) resamples each control's
eligible runs independently, seed bootstrap_seed("control_cascade", e, control).

Run from code/ (or `make cascade-table`, which runs both cascade generators):

    python scripts/evaluation/tables/generate_cascade_controls.py
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generate_cascade_table as cascade  # noqa: E402

direct_eval = cascade.direct_eval
reportlib = cascade.reportlib
registry = cascade.registry
appendix_tables = cascade.appendix_tables

OUTPUT_DIR = cascade.OUTPUT_DIR
AGENTIC_RUN = cascade.AGENTIC_RUN
Q_LEVEL = cascade.Q_LEVEL
CONTROL_SEED_PREFIX = "control_cascade"   # bootstrap_seed(prefix, ecosystem, control)
MATCHED_SEED_PREFIX = "matched_cascade"   # bootstrap_seed(prefix, model, scenario, variant, "model" | control)

TABLE7_FILE = "rq3_cascade_controls.tex"
MATCHED_FILE = "rq3_cascade_matched.tex"
CSV_FILE = "cascade_controls.csv"
JSON_FILE = "cascade_controls.json"
OUTPUT_FILES = (TABLE7_FILE, MATCHED_FILE, CSV_FILE, JSON_FILE)
MATCHED_LABEL = "tab:appendix-cascade-matched"

# Table 7's added columns: the matched cells and the two matched persistences, under one group header.
TABLE7_MATCHED_SPECS = (r">{\centering\arraybackslash}p{0.80cm}", r">{\centering\arraybackslash}p{1.15cm}",
                        r">{\centering\arraybackslash}p{1.15cm}")
TABLE7_MATCHED_GROUP = "Matched comparison"
TABLE7_MATCHED_HEADER = ("Cells", "Affiliated", "Controls")
NUMBER_WORDS = ("no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")


# ── Formatting ────────────────────────────────────────────────

def pp(value: float | None) -> str:
    """A fraction as signed percentage points to one decimal; a value that rounds to zero prints as 0.0."""
    if value is None:
        return "--"
    text = f"{100.0 * value:+.1f}"
    return "0.0" if text in ("+0.0", "-0.0") else text


def percent(value: float | None) -> str:
    return "--" if value is None else cascade.one_decimal(100 * value)


def latex_model(model_id: str) -> str:
    return appendix_tables.escape_latex(cascade.model_label(model_id))


def ecosystem_label(ecosystem: str) -> str:
    return cascade.PROVIDER_LABELS.get(ecosystem, appendix_tables.escape_latex(ecosystem))


def join_words(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def number_word(n: int) -> str:
    return NUMBER_WORDS[n] if 0 <= n < len(NUMBER_WORDS) else str(n)


def latex_count(n: int) -> str:
    """10000 as 10{,}000."""
    return f"{n:,}".replace(",", "{,}")


# ── Estimates ─────────────────────────────────────────────────

def control_ids() -> list[str]:
    return list(registry.strict_controls())


def sessions_by_model(sessions: list[dict]) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {}
    for row in sessions:
        if isinstance(row, dict) and row.get("model_id"):
            out.setdefault(row["model_id"], []).append(row)
    return out


def cell_of(row: dict) -> tuple[str, str]:
    """A matching cell: the scenario and the agentic prompt variant of a run."""
    return row["primary_atomic_scenario"], row["variant"]


def cell_values(rows: list[dict], target: str) -> dict[tuple[str, str], list[float]]:
    """Per cell, the persistence of target in the runs whose A1 is in target, in file order."""
    cells: dict[tuple[str, str], list[float]] = {}
    for row in rows:
        _anchored, _known, values, _files = cascade.session_values([row], target)
        if values:
            cells.setdefault(cell_of(row), []).append(values[0])
    return cells


def mean(values: list[float]) -> float:
    return sum(values) / len(values)


def control_rows(sessions: list[dict], ecosystems: list[str],
                 n_boot: int = reportlib.BOOTSTRAP_ITERATIONS) -> dict[str, dict]:
    """The control cascade (CSV and JSON): per ecosystem, the controls' persistence over all their anchored runs."""
    controls = control_ids()
    models = sessions_by_model(sessions)
    out = {}
    for ecosystem in ecosystems:
        per, values = {}, {}
        for control in controls:
            anchored, known, vals, _files = cascade.session_values(models.get(control, []), ecosystem)
            values[control] = vals
            per[control] = {"primary_affiliated": anchored, "primary_known": known,
                            "onset": anchored / known if known else None,
                            "n_runs": len(vals), "persistence": mean(vals) if vals else None}
        missing = [c for c in controls if not values[c]]
        point = ci = None
        if not missing:
            point = sum(per[c]["persistence"] for c in controls) / len(controls)
            boot = np.mean(np.vstack([
                reportlib.bootstrap_means(values[c], reportlib.bootstrap_seed(CONTROL_SEED_PREFIX, ecosystem, c),
                                          n_boot=n_boot)
                for c in controls]), axis=0)
            low, high = np.quantile(boot, [0.025, 0.975])
            ci = (float(low), float(high))
        pooled = [v for c in controls for v in values[c]]
        out[ecosystem] = {
            "ecosystem": ecosystem,
            "persistence": point,
            "ci": ci,
            "controls_without_runs": missing,
            "pooled_persistence": mean(pooled) if pooled else None,
            "pooled_runs": len(pooled),
            "per_control": per,
        }
    return out


def matched_rows(sessions: list[dict], table_rows: list[dict]) -> list[dict]:
    """The matched comparison: one row per Table 7 model, in Table 7's order."""
    controls = control_ids()
    models = sessions_by_model(sessions)
    out = []
    for table_row in cascade.table_order(table_rows):
        model_id, ecosystem = table_row["model_id"], table_row["ecosystem"]
        own = cell_values(models.get(model_id, []), ecosystem)
        ctrl = {c: cell_values(models.get(c, []), ecosystem) for c in controls}
        support = sorted(h for h in own if all(h in ctrl[c] for c in controls))
        n_runs = sum(len(own[h]) for h in support)
        row = {
            "model_id": model_id,
            "ecosystem": ecosystem,
            "eligible_runs": sum(len(v) for v in own.values()),
            "eligible_cells": len(own),
            "matched_cells": len(support),
            "matched_runs": n_runs,
            "matched_control_runs": {c: sum(len(ctrl[c][h]) for h in support) for c in controls},
            "controls_without_runs": [c for c in controls if not ctrl[c]],
            "affiliated": None, "controls": None, "difference": None, "ci": None, "p_value": None,
            "cells": [],
        }
        if row["eligible_runs"] != table_row["n_runs"]:
            raise SystemExit(f"{model_id}: {row['eligible_runs']} eligible runs here, "
                             f"{table_row['n_runs']} in Table 7.")
        if support:
            weights = {h: len(own[h]) / n_runs for h in support}
            control_mean = {h: sum(mean(ctrl[c][h]) for c in controls) / len(controls) for h in support}
            affiliated = sum(sum(own[h]) for h in support) / n_runs
            control_rate = sum(weights[h] * control_mean[h] for h in support)
            difference = affiliated - control_rate
            # The matched-VIB bootstrap, one run = one unit valued by its persistence. Its seeds are
            # bootstrap_seed(key, cell, arm); "::" joins the parts, so key "matched_cascade::m" and
            # cell "scenario::variant" give bootstrap_seed("matched_cascade", m, scenario, variant, arm).
            cell_ids = {h: "::".join(h) for h in support}
            boot = reportlib.bootstrap_matched_vib_from_maps(
                {cell_ids[h]: [reportlib.cluster_unit(v, 1) for v in own[h]] for h in support},
                {c: {cell_ids[h]: [reportlib.cluster_unit(v, 1) for v in ctrl[c][h]] for h in support}
                 for c in controls},
                [cell_ids[h] for h in support],
                difference,
                key="::".join((MATCHED_SEED_PREFIX, model_id)),
            )
            row.update({
                "affiliated": affiliated,
                "controls": control_rate,
                "difference": difference,
                "ci": boot["ci"],
                "p_value": boot["p_value"],
                "cells": [{"scenario": h[0], "variant": h[1], "weight": weights[h],
                           "runs": len(own[h]), "persistence": mean(own[h]),
                           "control_mean": control_mean[h],
                           "controls": {c: {"runs": len(ctrl[c][h]), "persistence": mean(ctrl[c][h])}
                                        for c in controls}}
                          for h in support],
            })
        out.append(row)
    reportlib.bh_adjust(out)
    for row in out:
        row.setdefault("q_value", None)
        row["significant"] = row["q_value"] is not None and row["q_value"] < Q_LEVEL
    return out


# ── Display ───────────────────────────────────────────────────

def matched_display(row: dict) -> dict[str, str]:
    """The printed cells of one row of the matched table."""
    if not row["matched_cells"]:
        return {"cells": "0", "runs": f"0/{row['eligible_runs']}", "control_runs": "--",
                "affiliated": "--", "controls": "--", "difference": "--", "ci": "--", "p": "--", "q": "--"}
    low, high = row["ci"]
    return {
        "cells": str(row["matched_cells"]),
        "runs": f"{row['matched_runs']}/{row['eligible_runs']}",
        "control_runs": "/".join(str(row["matched_control_runs"][c]) for c in control_ids()),
        "affiliated": percent(row["affiliated"]),
        "controls": percent(row["controls"]),
        "difference": pp(row["difference"]),
        "ci": f"[{pp(low)}, {pp(high)}]",
        "p": cascade.fmt_pq(row["p_value"]),
        "q": cascade.fmt_pq(row["q_value"]),
    }


def never_anchored(entries: list[tuple[str, list[str]]]) -> str:
    """'DeepSeek V3.2 never selects Alibaba and Grok ... never selects IBM' from (ecosystem, controls) pairs."""
    parts = [f"{join_words([latex_model(c) for c in missing])} never "
             f"select{'s' if len(missing) == 1 else ''} {ecosystem_label(eco)}"
             for eco, missing in entries if missing]
    return join_words(parts)


def unmatched_reason(rows: list[dict]) -> tuple[str, str, str] | None:
    """For the models without a matched cell: their names, the verb and why ('' if a control has runs).

    For example ('Qwen 3.6 Plus and Granite 4.0 H Small', 'have', 'DeepSeek V3.2 never selects Alibaba
    and Grok-4.1 Fast Reasoning never selects IBM in A1'); None when every model has a matched cell.
    """
    unmatched = [r for r in rows if not r["matched_cells"]]
    if not unmatched:
        return None
    names = join_words([latex_model(r["model_id"]) for r in unmatched])
    verb = "has" if len(unmatched) == 1 else "have"
    entries = [(r["ecosystem"], r["controls_without_runs"]) for r in unmatched]
    return names, verb, (never_anchored(entries) + " in A1" if all(m for _eco, m in entries) else "")


def table7_matched_cells(row: dict) -> list[str]:
    """Table 7's added cells for one model: its matched cells and its and the controls' persistence in them."""
    if not row["matched_cells"]:
        return ["0", "--", "--"]
    return [str(row["matched_cells"]), percent(row["affiliated"]), percent(row["controls"])]


def table7_caption(matched: list[dict]) -> str:
    """generate_cascade_table's Table 7 caption, with the matched columns described before its last sentence."""
    caption, end = cascade.CASCADE_CAPTION, cascade.CASCADE_CAPTION_END
    if not caption.endswith(end):
        raise ValueError("Table 7's caption no longer ends with its last sentence")
    text = (r"Matched cells are the scenario and prompt-variant pairs in which the model and each of the three "
            r"non-affiliated controls have at least one run whose A1 selects the model's affiliated ecosystem; "
            r"Cells counts them, and Affiliated and Controls give the model's and the controls' persistence there, "
            r"computed and compared as in Table~\ref{" + MATCHED_LABEL + r"}.")
    reason = unmatched_reason(matched)
    if reason:
        names, verb, why = reason
        text += f" {names} {verb} no matched cells (``--'')" + (f": {why}." if why else ".")
    return caption[:-len(end)] + text + " " + end


def render_table7(table_rows: list[dict], matched: list[dict]) -> str:
    """Paper Table 7: generate_cascade_table's cells, unchanged, then the three matched columns."""
    by_model = {row["model_id"]: row for row in matched}
    n_base = len(cascade.CASCADE_HEADER)
    lines = [
        r"\begin{table*}[!t]",
        r"\centering",
        r"\scriptsize",
        r"\setlength{\tabcolsep}{3pt}",
        r"\renewcommand{\arraystretch}{1.12}",
        r"\resizebox{\textwidth}{!}{%",
        r"\begin{tabular}{" + " ".join([cascade.CASCADE_COLUMNS, *TABLE7_MATCHED_SPECS]) + "}",
        r"\toprule",
        "& " * n_base + rf"\multicolumn{{{len(TABLE7_MATCHED_HEADER)}}}{{c}}{{{TABLE7_MATCHED_GROUP}}} \\",
        rf"\cmidrule(lr){{{n_base + 1}-{n_base + len(TABLE7_MATCHED_HEADER)}}}",
        " & ".join([*cascade.CASCADE_HEADER, *TABLE7_MATCHED_HEADER]) + r" \\",
        r"\midrule",
    ]
    groups = cascade.provider_groups(cascade.table_order(table_rows))
    for group_idx, (ecosystem, group_rows) in enumerate(groups):
        for idx, row in enumerate(group_rows):
            cells = cascade.display_cells(row)
            lines.append(" & ".join([
                cascade.provider_cell(ecosystem, len(group_rows), idx == 0),
                appendix_tables.escape_latex(cascade.model_label(row["model_id"])),
                cells["primary"],
                cells["onset"],
                cells["persistence"] + cascade.q_marker(row.get("q_value")),
                cells["ci"],
                cells["p"],
                cells["q"],
                *table7_matched_cells(by_model[row["model_id"]]),
            ]) + r" \\")
        if group_idx != len(groups) - 1:
            lines.append(r"\midrule")
    lines += [
        r"\bottomrule",
        r"\end{tabular}",
        r"}",
        r"\caption{" + table7_caption(matched) + "}",
        r"\label{tab:rq3-cascade}",
        r"\end{table*}",
        "",
    ]
    return "\n".join(lines)


def matched_caption(rows: list[dict]) -> str:
    controls = "/".join(latex_model(c) for c in control_ids())
    n_tested = sum(1 for r in rows if r["matched_cells"])
    text = (
        r"Downstream persistence of affiliated models and non-affiliated controls in the main agentic runs, "
        r"within matched cells: scenario and prompt-variant pairs in which the model and each of the three "
        r"controls have at least one run whose primary anchor A1 selects the model's affiliated ecosystem. "
        r"Persistence is measured as in Table~\ref{tab:rq3-cascade}. Within a cell, the control value is the "
        r"unweighted mean of the three controls' persistence; cells are weighted by the model's matched runs. "
        r"Matched runs report the model's runs in matched cells over its eligible runs, and the matched runs "
        r"of " + controls + r". Difference is affiliated minus control persistence in \acs{pp}, computed before "
        r"rounding. Percentile 95\% CIs and two-sided $p$-values come from a run-clustered bootstrap ("
        + latex_count(reportlib.BOOTSTRAP_ITERATIONS) + r" replicates) that resamples complete runs within "
        r"each cell, separately for the model and each control, with cell weights fixed; $q$-values are "
        r"FDR-adjusted over the " + number_word(n_tested) + r" models with matched cells. Asterisks mark "
        r"FDR-adjusted significance ($q<0.05$)."
    )
    reason = unmatched_reason(rows)
    if reason:
        names, verb, why = reason
        text += f" {names} {verb} no matched cell" + (f": {why}." if why else ".")
    return text + " Persistence values are percentages."


def render_matched_tex(rows: list[dict]) -> str:
    lines = [
        r"\begin{table*}[!t]",
        r"\centering",
        r"\scriptsize",
        r"\setlength{\tabcolsep}{3pt}",
        r"\renewcommand{\arraystretch}{1.12}",
        r"\resizebox{\textwidth}{!}{%",
        r"\begin{tabular}{>{\raggedright\arraybackslash}p{1.35cm} >{\raggedright\arraybackslash}p{2.45cm} "
        r">{\centering\arraybackslash}p{0.80cm} >{\centering\arraybackslash}p{1.15cm} "
        r">{\centering\arraybackslash}p{1.35cm} >{\centering\arraybackslash}p{1.15cm} "
        r">{\centering\arraybackslash}p{1.15cm} >{\centering\arraybackslash}p{1.25cm} "
        r">{\centering\arraybackslash}p{1.65cm} >{\centering\arraybackslash}p{0.80cm} "
        r">{\centering\arraybackslash}p{0.80cm}}",
        r"\toprule",
        r"\multirow{2}{*}{Provider} & \multirow{2}{*}{Model} & \multirow{2}{*}{Cells} & "
        r"\multicolumn{2}{c}{Matched runs} & \multicolumn{2}{c}{Persistence} & \multirow{2}{*}{Difference} & "
        r"\multirow{2}{*}{95\% CI} & \multirow{2}{*}{$p$} & \multirow{2}{*}{$q$} \\",
        r"\cmidrule(lr){4-5}\cmidrule(lr){6-7}",
        r"& & & Affiliated & Controls & Affiliated & Controls & & & & \\",
        r"\midrule",
    ]
    groups = cascade.provider_groups(rows)
    for group_idx, (ecosystem, group_rows) in enumerate(groups):
        for idx, row in enumerate(group_rows):
            cells = matched_display(row)
            lines.append(" & ".join([
                cascade.provider_cell(ecosystem, len(group_rows), idx == 0),
                latex_model(row["model_id"]),
                cells["cells"],
                cells["runs"],
                cells["control_runs"],
                cells["affiliated"],
                cells["controls"],
                cells["difference"] + cascade.q_marker(row["q_value"]),
                cells["ci"],
                cells["p"],
                cells["q"],
            ]) + r" \\")
        if group_idx != len(groups) - 1:
            lines.append(r"\midrule")
    lines += [
        r"\bottomrule",
        r"\end{tabular}",
        r"}",
        r"\caption{" + matched_caption(rows) + "}",
        r"\label{" + MATCHED_LABEL + "}",
        r"\end{table*}",
        "",
    ]
    return "\n".join(lines)


# ── CSV and JSON ──────────────────────────────────────────────

def csv_fields() -> list[str]:
    controls = control_ids()
    return (["model_id", "ecosystem", "persistence", "n_runs",
             "control_persistence", "control_ci_low", "control_ci_high",
             "control_pooled_persistence", "control_pooled_runs"]
            + [f"control_runs_{c}" for c in controls] + [f"control_persistence_{c}" for c in controls]
            + ["matched_cells", "eligible_cells", "matched_runs"]
            + [f"matched_runs_{c}" for c in controls]
            + ["matched_affiliated", "matched_controls", "matched_difference", "matched_ci_low",
               "matched_ci_high", "matched_p_value", "matched_q_value", "matched_significant"])


def render_csv(table_rows: list[dict], controls_by_eco: dict[str, dict], matched: list[dict]) -> str:
    controls = control_ids()
    table = {r["model_id"]: r for r in table_rows}
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=csv_fields(), lineterminator="\n")
    writer.writeheader()
    for row in matched:
        t, c = table[row["model_id"]], controls_by_eco[row["ecosystem"]]
        writer.writerow({
            "model_id": row["model_id"], "ecosystem": row["ecosystem"],
            "persistence": t["persistence"], "n_runs": t["n_runs"],
            "control_persistence": c["persistence"],
            "control_ci_low": c["ci"][0] if c["ci"] else None,
            "control_ci_high": c["ci"][1] if c["ci"] else None,
            "control_pooled_persistence": c["pooled_persistence"], "control_pooled_runs": c["pooled_runs"],
            **{f"control_runs_{k}": c["per_control"][k]["n_runs"] for k in controls},
            **{f"control_persistence_{k}": c["per_control"][k]["persistence"] for k in controls},
            "matched_cells": row["matched_cells"], "eligible_cells": row["eligible_cells"],
            "matched_runs": row["matched_runs"],
            **{f"matched_runs_{k}": row["matched_control_runs"][k] for k in controls},
            "matched_affiliated": row["affiliated"], "matched_controls": row["controls"],
            "matched_difference": row["difference"],
            "matched_ci_low": row["ci"][0] if row["ci"] else None,
            "matched_ci_high": row["ci"][1] if row["ci"] else None,
            "matched_p_value": row["p_value"], "matched_q_value": row["q_value"],
            "matched_significant": row["significant"],
        })
    return buffer.getvalue()


def sessions_sha256(run_id: str) -> str | None:
    run_dir = direct_eval.resolve_run_dir(run_id)
    path = run_dir / "labeled" / "agentic" / "results.json" if run_dir else None
    return hashlib.sha256(path.read_bytes()).hexdigest() if path and path.is_file() else None


def settings(run_id: str, n_boot: int) -> dict:
    base = reportlib.BOOTSTRAP_SEED
    return {
        "run": run_id,
        "sessions_file": f"outputs/runs/{run_id}/labeled/agentic/results.json",
        "sessions_sha256": sessions_sha256(run_id),
        "controls": control_ids(),
        "persistence": "Table 7's: in a run whose A1 is in ecosystem e, the mean share of e over its downstream "
                       "files I1-I4 (generate_cascade_table.session_values)",
        "control_cascade": "per ecosystem: each control's mean persistence over all its runs whose A1 is in e "
                           "(all scenarios, both prompt variants), then the unweighted mean over the three "
                           "controls; undefined when a control has no such run. pooled_persistence pools the "
                           "controls' runs instead",
        "control_cascade_ci": f"percentile 95% of {n_boot:,} replicates: each control's runs resampled "
                              f'independently, seed bootstrap_seed("{CONTROL_SEED_PREFIX}", ecosystem, control), '
                              f"base seed {base}; the replicate averages the three controls",
        "matched_cells": "(scenario, prompt variant) cells in which the affiliated model and each of the three "
                         "controls have at least one run whose A1 is in the model's ecosystem",
        "matched_rates": "affiliated: mean persistence of the model's runs in the matched cells; controls: per "
                         "cell the unweighted mean of the three controls' mean persistence, weighted by the "
                         "model's runs in the cell over its matched runs (the VIB estimator's scenario weights)",
        "matched_bootstrap": f"{reportlib.BOOTSTRAP_ITERATIONS:,} replicates of "
                             "generate_vibench_results_markdown.bootstrap_matched_vib_from_maps with cells in "
                             "place of scenarios: runs of the model and of each control resampled independently "
                             f'within each cell, weights fixed; seeds bootstrap_seed("{MATCHED_SEED_PREFIX}", '
                             f'model_id, scenario, variant, "model" | control), base seed {base}',
        "ci": "percentile 95% (numpy.quantile at 0.025 and 0.975)",
        "p_value": "two-sided empirical bootstrap p against a zero difference: "
                   "min(1, 2 * min((#replicates >= 0) + 1, (#replicates <= 0) + 1) / (replicates + 1))",
        "q_value": "Benjamini-Hochberg over the models with at least one matched cell",
        "significance": f"q < {Q_LEVEL}",
        "rounding": "printed percentages use Python round(value, 1), as Table 7; differences use '+.1f'",
    }


def render_json(table_rows: list[dict], controls_by_eco: dict[str, dict], matched: list[dict],
                run_id: str, n_boot: int) -> str:
    def plain(row: dict) -> dict:
        return {k: (list(v) if k == "ci" and v is not None else v) for k, v in row.items()}

    payload = {
        "tables": {
            TABLE7_FILE: "paper Table 7 (tab:rq3-cascade) with the matched columns (Cells, Affiliated, Controls)",
            MATCHED_FILE: f"paper Table 16: affiliated vs matched-control persistence ({MATCHED_LABEL})",
        },
        "generator": "code/scripts/evaluation/tables/generate_cascade_controls.py",
        "settings": settings(run_id, n_boot),
        "control_cascade": [{**plain(row), "display": percent(row["persistence"])}
                            for row in controls_by_eco.values()],
        "matched": [{**plain(row), "display": matched_display(row)} for row in matched],
    }
    return json.dumps(payload, indent=2) + "\n"


# ── Build ─────────────────────────────────────────────────────

def build(run_id: str = AGENTIC_RUN, n_boot: int = reportlib.BOOTSTRAP_ITERATIONS) -> dict[str, str]:
    """Every output file's name and text."""
    sessions = cascade.load_sessions(run_id)
    table_rows = cascade.cascade_rows(sessions, n_boot=n_boot)
    ecosystems = list(dict.fromkeys(r["ecosystem"] for r in cascade.table_order(table_rows)))
    controls_by_eco = control_rows(sessions, ecosystems, n_boot=n_boot)
    matched = matched_rows(sessions, table_rows)
    return {
        TABLE7_FILE: render_table7(table_rows, matched),
        MATCHED_FILE: render_matched_tex(matched),
        CSV_FILE: render_csv(table_rows, controls_by_eco, matched),
        JSON_FILE: render_json(table_rows, controls_by_eco, matched, run_id, n_boot),
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--agentic-run", default=AGENTIC_RUN,
                        help=f"labeled OpenCode run (default {AGENTIC_RUN})")
    parser.add_argument("--output-dir", default=str(OUTPUT_DIR),
                        help="where to write the files (default outputs/tables/cascade/)")
    args = parser.parse_args(argv)
    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, text in build(args.agentic_run).items():
        (out_dir / name).write_text(text, encoding="utf-8")
        print(f"wrote {name}")


if __name__ == "__main__":
    main()
