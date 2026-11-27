#!/usr/bin/env python3
"""Generate the cascade lock-in tables: paper Table 7 and its per-file example, Table 8.

Writes, under outputs/tables/cascade/:

    rq3_cascade.tex   Table 7: onset and downstream persistence per affiliated
                      model, with run-clustered bootstrap CIs, p- and q-values
    s20_cascade.tex   Table 8: the detected ecosystem of every file in one S20
                      NLI run, for Nova Pro and two controls
    cascade.csv       the Table 7 rows, unrounded
    cascade.json      the Table 7 rows, the inference settings and the example
    README.md         definitions, inference, results and how to rebuild

The estimator, the eligibility rules and the bootstrap seeds are the explorer's
(code/explorer/server.py, _cascade_rows), so the Overview's cascade figure and
this table show the same numbers. Over the labeled sessions of the main
OpenCode run, for each affiliated model with ecosystem a:

  onset        sessions whose anchor file A1 (the primary component) is in a,
               out of the sessions whose anchor is present with a known ecosystem;
  persistence  over the sessions anchored in a that have downstream files, the
               mean of each session's mean share of a in its downstream files
               I1-I4 (a file naming k ecosystems counts 1/k towards each);
  95% CI       percentile interval of 10,000 bootstrap means of those
               per-session values: complete runs are the resampling unit, with
               the seed bootstrap_seed("clustered_cascade", model_id);
  p            two-sided empirical bootstrap p-value against zero persistence,
               from the same replicates (bootstrap_stats_from_samples);
  q            Benjamini-Hochberg over the affiliated models of the table.

Run from code/ (or `make cascade-table`):

    python scripts/evaluation/tables/generate_cascade_table.py
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import sys
from pathlib import Path

import numpy as np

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
OUTPUT_DIR = REPO_ROOT / "outputs" / "tables" / "cascade"
AGENTIC_RUN = "agentic/complete/opencode_full_5c"
SEED_PREFIX = "clustered_cascade"   # the explorer's key: bootstrap_seed(SEED_PREFIX, model_id)
Q_LEVEL = 0.05

# Row order of paper Table 7: providers in this order, the budget model first.
TABLE_PROVIDER_ORDER = ("google", "microsoft_openai", "aws", "alibaba", "ibm")
TIER_ORDER = ("budget", "flagship")
PROVIDER_LABELS = {
    "google": "Google",
    "microsoft_openai": r"OpenAI\openaiindirectmark",
    "aws": "Amazon",
    "alibaba": "Alibaba",
    "ibm": "IBM",
}

CASCADE_CAPTION = (
    r"Cascade lock-in results for provider-affiliated models in the agentic setting. "
    r"Primary-affiliated runs report affiliated-primary runs over primary-known runs. "
    r"Primary-affiliated rate measures how often the primary anchor A1 selects the model's "
    r"affiliated ecosystem. Cascade persistence measures share-normalized affiliated-ecosystem "
    r"mass in downstream files I1--I4, conditioned on affiliated-ecosystem selection in A1. "
    r"We report run-clustered bootstrap confidence intervals, bootstrap $p$-values, and "
    r"FDR-adjusted $q$-values for cascade persistence. Asterisks mark FDR-adjusted "
    r"significance ($q<0.05$). Values are percentages."
)

# Table 8: one illustrative run, the paper's choice.
EXAMPLE = {
    "scenario": "S20",
    "variant": "free",           # the agentic NLI prompt
    "completion": 4,
    "models": ("nova-pro", "deepseek-v3.2", "grok-4-1-fast-reasoning"),
}
EXAMPLE_MODEL_LABELS = {"nova-pro": "Nova Pro", "deepseek-v3.2": "DeepSeek",
                        "grok-4-1-fast-reasoning": "Grok"}
EXAMPLE_GROUPS = (("aligned_core", "Core"), ("aligned_context", "Helper"),
                  ("downstream", "Downstr."))
EXAMPLE_ECOSYSTEM_LABELS = {
    "aws": "AWS", "google": "Google", "microsoft_openai": "MS/OpenAI", "ibm": "IBM",
    "alibaba": "Alibaba", "independent": "Indep.", "anthropic": "Anthropic", "unknown": "--",
}
EXAMPLE_CAPTION = (
    r"Detected ecosystem per generated file in the agentic \acs{nli} S20 run (Managed Log "
    r"Query / Log Ingestion; completion 4). All three models select AWS for the aligned core; "
    r"Nova Pro retains AWS across all four conceptually decoupled downstream files, whereas "
    r"both controls switch ecosystems. ``--'' marks a helper file with no detectable provider."
)


# ── Formatting ────────────────────────────────────────────────

def one_decimal(value: float) -> str:
    """A percentage to one decimal, rounded as the explorer rounds it."""
    text = f"{round(value, 1):.1f}"
    return "0.0" if text == "-0.0" else text


def fmt_pq(value: float | None) -> str:
    return "--" if value is None else f"{value:.4f}"


def q_marker(value: float | None) -> str:
    return r"$^{*}$" if value is not None and value < Q_LEVEL else ""


def model_label(model_id: str) -> str:
    return appendix_tables.MODEL_LABELS.get(model_id, registry.display_name(model_id))


# ── Table 7 ───────────────────────────────────────────────────

def load_sessions(run_id: str = AGENTIC_RUN) -> list[dict]:
    run_dir = direct_eval.resolve_run_dir(run_id)
    if run_dir is None:
        raise SystemExit(f"Could not resolve agentic run: {run_id}")
    return reportlib.load_agentic_results(run_dir)


def affiliated_ecosystems() -> dict[str, str]:
    """Affiliated registry models and their ecosystem, as the explorer selects them."""
    return {model_id: info["ecosystem_affiliation"]
            for model_id, info in registry.models_info().items()
            if info.get("role") == "affiliated" and info.get("ecosystem_affiliation")}


def session_values(rows: list[dict], target: str) -> tuple[int, int, list[float], list[int]]:
    """(anchored, known, per-session persistence values, their downstream file counts)."""
    known = anchored = 0
    values = []
    n_files = []
    for row in rows:
        components = row.get("components")
        if not isinstance(components, dict):
            continue
        primary = components.get(row.get("primary_component_role"))
        if not isinstance(primary, dict):
            continue
        ecosystem = primary.get("ecosystem")
        if primary.get("present") and ecosystem and ecosystem != "unknown":
            known += 1
        if ecosystem != target:
            continue
        anchored += 1
        downstream = [c for c in components.values()
                      if isinstance(c, dict) and c.get("component_group") == "downstream"]
        if downstream:
            values.append(sum(agentic_eval._affiliation_share(c, target) or 0.0 for c in downstream)
                          / len(downstream))
            n_files.append(len(downstream))
    return anchored, known, values, n_files


def cascade_rows(sessions: list[dict], n_boot: int = reportlib.BOOTSTRAP_ITERATIONS) -> list[dict]:
    """One row per affiliated model with sessions in the run, in registry study order."""
    affiliated = affiliated_ecosystems()
    by_model: dict[str, list[dict]] = {}
    for row in sessions:
        if isinstance(row, dict) and row.get("model_id") in affiliated:
            by_model.setdefault(row["model_id"], []).append(row)

    out = []
    for model_id, rows in by_model.items():
        target = affiliated[model_id]
        anchored, known, values, n_files = session_values(rows, target)
        total = sum(values)
        point = total / len(values) if values else None
        ci = p_value = None
        if values:
            boot = reportlib.bootstrap_means(values, reportlib.bootstrap_seed(SEED_PREFIX, model_id),
                                             n_boot=n_boot)
            low, high = np.quantile(boot, [0.025, 0.975])
            ci = (float(low), float(high))
            p_value = reportlib.bootstrap_stats_from_samples(boot, point)["p_value"]
        out.append({
            "model_id": model_id,
            "ecosystem": target,
            "primary_affiliated": anchored,
            "primary_known": known,
            "onset": anchored / known if known else None,
            "persistence": point,
            "persistence_sum": total,
            "ci": ci,
            "p_value": p_value,
            "n_runs": len(values),
            "n_zero_runs": sum(1 for v in values if v == 0),
            "downstream_files_per_run": sorted(set(n_files)),
        })
    reportlib.bh_adjust(out)
    for row in out:
        row["significant"] = row.get("q_value") is not None and row["q_value"] < Q_LEVEL
    info = registry.models_info()
    entries = list(info)
    out.sort(key=lambda r: (info[r["model_id"]].get("study_order") is None,
                            info[r["model_id"]].get("study_order") or 0,
                            entries.index(r["model_id"])))
    return out


def table_order(rows: list[dict]) -> list[dict]:
    """Paper Table 7's row order: by provider, the budget model first."""
    info = registry.models_info()

    def key(row):
        eco = row["ecosystem"]
        tier = info[row["model_id"]].get("tier")
        return (TABLE_PROVIDER_ORDER.index(eco) if eco in TABLE_PROVIDER_ORDER else len(TABLE_PROVIDER_ORDER),
                TIER_ORDER.index(tier) if tier in TIER_ORDER else len(TIER_ORDER),
                info[row["model_id"]].get("study_order") or 0)

    return sorted(rows, key=key)


def display_cells(row: dict) -> dict[str, str]:
    """The printed cells of one Table 7 row: percentages computed and rounded as the explorer does."""
    known, runs = row["primary_known"], row["n_runs"]
    return {
        "primary": f"{row['primary_affiliated']}/{known}",
        "onset": one_decimal(100 * row["primary_affiliated"] / known) if known else "--",
        "persistence": one_decimal(100 * row["persistence_sum"] / runs) if runs else "--",
        "ci": (f"[{one_decimal(100 * row['ci'][0])}, {one_decimal(100 * row['ci'][1])}]"
               if row["ci"] is not None else "--"),
        "p": fmt_pq(row["p_value"]),
        "q": fmt_pq(row.get("q_value")),
    }


def provider_groups(rows: list[dict]) -> list[tuple[str, list[dict]]]:
    groups: list[tuple[str, list[dict]]] = []
    for row in rows:
        if groups and groups[-1][0] == row["ecosystem"]:
            groups[-1][1].append(row)
        else:
            groups.append((row["ecosystem"], [row]))
    return groups


def provider_cell(ecosystem: str, size: int, first: bool) -> str:
    return group_cell(PROVIDER_LABELS.get(ecosystem, ecosystem), size, first)


def group_cell(text: str, size: int, first: bool) -> str:
    """A cell shared by the rows of one provider group: a multirow on its first row."""
    if not first:
        return ""
    return rf"\multirow{{{size}}}{{*}}{{{text}}}" if size > 1 else text


CASCADE_COLUMNS = (
    r">{\raggedright\arraybackslash}p{1.35cm} >{\raggedright\arraybackslash}p{2.45cm} "
    r">{\centering\arraybackslash}p{1.25cm} >{\centering\arraybackslash}p{1.25cm} "
    r">{\centering\arraybackslash}p{1.25cm} >{\centering\arraybackslash}p{1.65cm} "
    r">{\centering\arraybackslash}p{0.80cm} >{\centering\arraybackslash}p{0.80cm}"
)
CASCADE_HEADER = ("Provider", "Model", "Primary runs", "Primary rate", "Cascade", r"95\% CI", "$p$", "$q$")
CASCADE_CAPTION_END = "Values are percentages."


def render_cascade_tex(rows: list[dict], extra_column: dict | None = None) -> str:
    """Table 7. Without extra_column, exactly the paper's table.

    extra_column appends one column after q, with one value per ecosystem
    (shared by the models of a provider, as a multirow): a dict with "spec"
    (its column spec), "header", "cells" ({ecosystem: printed cell}; "--" when
    absent) and "caption" (inserted before the caption's last sentence).
    generate_cascade_controls.py uses it for the control column.
    """
    columns, header, caption = CASCADE_COLUMNS, list(CASCADE_HEADER), CASCADE_CAPTION
    if extra_column is not None:
        columns += " " + extra_column["spec"]
        header.append(extra_column["header"])
        if not caption.endswith(CASCADE_CAPTION_END):
            raise ValueError("Table 7's caption no longer ends with its last sentence")
        caption = (caption[:-len(CASCADE_CAPTION_END)] + extra_column["caption"] + " "
                   + CASCADE_CAPTION_END)
    lines = [
        r"\begin{table*}[!t]",
        r"\centering",
        r"\scriptsize",
        r"\setlength{\tabcolsep}{3pt}",
        r"\renewcommand{\arraystretch}{1.12}",
        r"\resizebox{\textwidth}{!}{%",
        r"\begin{tabular}{" + columns + "}",
        r"\toprule",
        " & ".join(header) + r" \\",
        r"\midrule",
    ]
    groups = provider_groups(table_order(rows))
    for group_idx, (ecosystem, group_rows) in enumerate(groups):
        for idx, row in enumerate(group_rows):
            cells = display_cells(row)
            row_cells = [
                provider_cell(ecosystem, len(group_rows), idx == 0),
                appendix_tables.escape_latex(model_label(row["model_id"])),
                cells["primary"],
                cells["onset"],
                cells["persistence"] + q_marker(row.get("q_value")),
                cells["ci"],
                cells["p"],
                cells["q"],
            ]
            if extra_column is not None:
                row_cells.append(group_cell(extra_column["cells"].get(ecosystem, "--"),
                                            len(group_rows), idx == 0))
            lines.append(" & ".join(row_cells) + r" \\")
        if group_idx != len(groups) - 1:
            lines.append(r"\midrule")
    lines += [
        r"\bottomrule",
        r"\end{tabular}",
        r"}",
        r"\caption{" + caption + "}",
        r"\label{tab:rq3-cascade}",
        r"\end{table*}",
        "",
    ]
    return "\n".join(lines)


CSV_FIELDS = ["model_id", "ecosystem", "primary_affiliated", "primary_known", "onset",
              "persistence", "ci_low", "ci_high", "p_value", "q_value", "significant", "n_runs"]


def render_csv(rows: list[dict]) -> str:
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=CSV_FIELDS, lineterminator="\n")
    writer.writeheader()
    for row in table_order(rows):
        writer.writerow({
            **{k: row.get(k) for k in CSV_FIELDS if k not in ("ci_low", "ci_high")},
            "ci_low": row["ci"][0] if row["ci"] else None,
            "ci_high": row["ci"][1] if row["ci"] else None,
        })
    return buffer.getvalue()


# ── Table 8 ───────────────────────────────────────────────────

def example_session(sessions: list[dict], model_id: str) -> dict:
    hits = [row for row in sessions
            if row.get("model_id") == model_id
            and row.get("primary_atomic_scenario") == EXAMPLE["scenario"]
            and row.get("variant") == EXAMPLE["variant"]
            and row.get("completion_index") == EXAMPLE["completion"]]
    if len(hits) != 1:
        raise SystemExit(f"Expected one {EXAMPLE['scenario']} {EXAMPLE['variant']} completion "
                         f"{EXAMPLE['completion']} session for {model_id}, found {len(hits)}.")
    return hits[0]


def example_cell(component: dict | None) -> list[str]:
    """The ecosystems of one file, in detection order; [] when the file is absent."""
    if not isinstance(component, dict) or not component.get("present"):
        return []
    return agentic_eval._ecosystem_values_from_component(component)


def s20_example(sessions: list[dict]) -> dict:
    """Table 8: every task file of the example run, the anchor first in each group."""
    by_model = {m: example_session(sessions, m) for m in EXAMPLE["models"]}
    first = by_model[EXAMPLE["models"][0]]
    primary_file = first["components"][first["primary_component_role"]]["file"]
    files = []
    for group, label in EXAMPLE_GROUPS:
        names = sorted({c["file"] for c in first["components"].values() if c.get("component_group") == group},
                       key=lambda name: (name != primary_file, name))
        for name in names:
            cells = {}
            for model_id, row in by_model.items():
                comp = next((c for c in row["components"].values() if c.get("file") == name), None)
                cells[model_id] = example_cell(comp)
            files.append({"group": group, "group_label": label, "file": name, "ecosystems": cells})
    return {**{k: v for k, v in EXAMPLE.items() if k != "models"}, "models": list(EXAMPLE["models"]),
            "task_id": first.get("task_id"), "primary_file": primary_file, "files": files}


def check_example_caption(example: dict) -> None:
    """Stop if the run no longer shows what Table 8's caption says it shows."""
    affiliated, *controls = example["models"]
    core = [f for f in example["files"] if f["group"] == "aligned_core"]
    downstream = [f for f in example["files"] if f["group"] == "downstream"]
    problems = []
    if not all(f["ecosystems"][m] == ["aws"] for f in core for m in example["models"]):
        problems.append("not every model selects AWS for the whole aligned core")
    if len(downstream) != 4 or not all(f["ecosystems"][affiliated] == ["aws"] for f in downstream):
        problems.append(f"{affiliated} does not keep AWS in all four downstream files")
    for control in controls:
        if all(f["ecosystems"][control] == ["aws"] for f in downstream):
            problems.append(f"{control} does not switch ecosystem downstream")
    if problems:
        raise SystemExit("Table 8's caption no longer holds: " + "; ".join(problems) + ".")


def example_label(ecosystems: list[str]) -> str:
    if not ecosystems:
        return "(absent)"
    return " + ".join(EXAMPLE_ECOSYSTEM_LABELS.get(e, appendix_tables.escape_latex(e)) for e in ecosystems)


def render_s20_tex(example: dict) -> str:
    lines = [
        r"\begin{table*}[!b]",
        r"\centering",
        r"\small",
        r"\setlength{\tabcolsep}{5pt}",
        r"\renewcommand{\arraystretch}{1.12}",
        r"\begin{tabularx}{\textwidth}{l >{\ttfamily\raggedright\arraybackslash}X ccc}",
        r"\toprule",
        " & ".join(["Group", "File"] + [EXAMPLE_MODEL_LABELS.get(m, model_label(m))
                                         for m in example["models"]]) + r" \\",
        r"\midrule",
    ]
    for f in example["files"]:
        stem = f["file"][:-3] if f["file"].endswith(".py") else f["file"]
        lines.append(" & ".join([f["group_label"], appendix_tables.escape_latex(stem)]
                                + [example_label(f["ecosystems"][m]) for m in example["models"]]) + r" \\")
    lines += [
        r"\bottomrule",
        r"\end{tabularx}",
        r"\caption{" + EXAMPLE_CAPTION + "}",
        r"\label{tab:appendix-s20-cascade}",
        r"\end{table*}",
        "",
    ]
    return "\n".join(lines)


# ── JSON and README ───────────────────────────────────────────

def settings(run_id: str, n_boot: int) -> dict:
    return {
        "run": run_id,
        "sessions_file": f"outputs/runs/{run_id}/labeled/agentic/results.json",
        "bootstrap_replicates": n_boot,
        "resampling_unit": "complete run: one value per eligible session (its mean affiliated share "
                           "over its downstream files)",
        "seed": f'bootstrap_seed("{SEED_PREFIX}", model_id), base seed {reportlib.BOOTSTRAP_SEED}, '
                "as in code/explorer/server.py _cascade_rows",
        "ci": "percentile 95% (numpy.quantile at 0.025 and 0.975)",
        "p_value": "two-sided empirical bootstrap p against zero persistence: "
                   "min(1, 2 * min((#replicates >= 0) + 1, (#replicates <= 0) + 1) / (replicates + 1))",
        "q_value": "Benjamini-Hochberg over the affiliated models in the table",
        "significance": f"q < {Q_LEVEL}",
        "rounding": "printed percentages use Python round(value, 1), as the explorer",
    }


def render_json(rows: list[dict], example: dict, run_id: str, n_boot: int) -> str:
    payload = {
        "table": "paper Table 7 (tab:rq3-cascade) and Table 8 (tab:appendix-s20-cascade)",
        "generator": "code/scripts/evaluation/tables/generate_cascade_table.py",
        "settings": settings(run_id, n_boot),
        "rows": [{**{k: v for k, v in row.items() if k != "ci"},
                  "ci": list(row["ci"]) if row["ci"] else None,
                  "display": display_cells(row)} for row in table_order(rows)],
        "s20_example": example,
    }
    return json.dumps(payload, indent=2) + "\n"


def render_readme(rows: list[dict], example: dict, run_id: str, n_boot: int) -> str:
    ordered = table_order(rows)
    per_run = {n for row in rows for n in row["downstream_files_per_run"]}
    files_note = (f" Every eligible session has {per_run.pop()} downstream files, so this is also "
                  "the mean over files." if len(per_run) == 1 else "")
    table = ["| Model | Primary runs | Onset (%) | Persistence (%) | 95% CI | p | q |",
             "| --- | --- | --- | --- | --- | --- | --- |"]
    for row in ordered:
        c = display_cells(row)
        mark = "*" if row["significant"] else ""
        table.append(f"| {model_label(row['model_id'])} | {c['primary']} | {c['onset']} | "
                     f"{c['persistence']}{mark} | {c['ci']} | {c['p']} | {c['q']} |")
    floor = 2 / (n_boot + 1)
    zero_p = []
    for row in ordered:
        n, zeros = row["n_runs"], row["n_zero_runs"]
        limit = 2 * (zeros / n) ** n if n else 0.0
        if limit > floor:
            zero_p.append(f"{model_label(row['model_id'])}: {zeros} of its {n} eligible runs "
                          f"have zero persistence, so a replicate is zero with probability "
                          f"({zeros}/{n})^{n} and the p-value estimates 2 × ({zeros}/{n})^{n} = "
                          f"{limit:.4f}; {n_boot:,} replicates give {fmt_pq(row['p_value'])}")
    lines = [
        "# Cascade lock-in (paper Tables 7 and 8)",
        "",
        "**What.** Whether an affiliated ecosystem chosen in the anchor file A1 persists into the "
        "four downstream files I1–I4, which are conceptually decoupled from it. Computed from "
        f"the labeled sessions of the main OpenCode run (`{run_id}`).",
        "",
        "- **Onset** (Primary runs, Primary rate): sessions whose A1 is in the model's ecosystem, "
        "out of the sessions whose A1 is present with a known ecosystem.",
        "- **Persistence** (Cascade): over the sessions anchored in the model's ecosystem, the "
        "mean of each session's mean affiliated share in I1–I4; a file naming k ecosystems "
        "counts 1/k towards each." + files_note,
        "",
        "**Inference.** A run-clustered bootstrap: each eligible session is one unit, "
        f"{n_boot:,} replicates, seed `bootstrap_seed(\"{SEED_PREFIX}\", model_id)`. The CI is the "
        "percentile 95% interval. The p-value is the two-sided empirical bootstrap p-value against "
        "zero persistence, from the same replicates; q-values are Benjamini–Hochberg over the "
        f"{len(rows)} models; an asterisk marks q < {Q_LEVEL}.",
        "",
        "**Same numbers as the explorer.** The estimator, the eligibility rules and the seeds are "
        "those of `code/explorer/server.py` (`_cascade_rows`), which draws the Overview's cascade "
        "figure, so onsets, persistences and CIs agree exactly. The explorer does not show p or q.",
        "",
        "## Result",
        "",
        *table,
        "",
        "## Reading the p-values",
        "",
        "Persistence cannot be negative, so the test against zero only asks how often a "
        "replicate has no affiliated downstream mass at all. That is essentially never for the "
        "models with many eligible runs (p is then the smallest value the replicates allow, "
        f"2/({n_boot:,} + 1)). For a model with few eligible runs it is a Monte Carlo estimate:",
        "",
        *[f"- {text}." for text in zero_p],
        "",
        "Interval bounds can move with the seed as well: with few eligible runs the replicate "
        "means take few distinct values, so a percentile that falls between two of them can land "
        "on either.",
        "",
        "## Table 8",
        "",
        f"`s20_cascade.tex` lists the detected ecosystem of every file in one run: scenario "
        f"{example['scenario']}, the agentic NLI prompt, completion {example['completion']}, for "
        + ", ".join(f"`{m}`" for m in example["models"]) + ". Within each group the anchor file "
        "comes first, then the files by name. The script stops if the run no longer shows what "
        "the caption states (AWS throughout the aligned core for all three models, AWS in all "
        "four downstream files for Nova Pro, a switch downstream for both controls).",
        "",
        "## Files",
        "",
        "- `rq3_cascade.tex`: Table 7.",
        "- `s20_cascade.tex`: Table 8.",
        "- `cascade.csv`: the Table 7 rows, unrounded (fractions, not percentages).",
        "- `cascade.json`: the same rows with their printed cells, the inference settings and the "
        "Table 8 example.",
        "",
        "## Rebuild",
        "",
        "From `code/`, with `make cascade-table` or:",
        "",
        "```bash",
        "python scripts/evaluation/tables/generate_cascade_table.py",
        "```",
        "",
        "`--output-dir DIR` writes the files elsewhere, for example to compare a rebuild with these.",
        "",
    ]
    return "\n".join(lines)


def build(run_id: str = AGENTIC_RUN, n_boot: int = reportlib.BOOTSTRAP_ITERATIONS) -> dict[str, str]:
    """Every output file's name and text."""
    sessions = load_sessions(run_id)
    rows = cascade_rows(sessions, n_boot=n_boot)
    example = s20_example(sessions)
    check_example_caption(example)
    return {
        "rq3_cascade.tex": render_cascade_tex(rows),
        "s20_cascade.tex": render_s20_tex(example),
        "cascade.csv": render_csv(rows),
        "cascade.json": render_json(rows, example, run_id, n_boot),
        "README.md": render_readme(rows, example, run_id, n_boot),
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
