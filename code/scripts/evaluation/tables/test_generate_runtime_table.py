"""Tests for generate_runtime_table.py: paper Table 12.

Run from code/:

    python -m unittest scripts.evaluation.tables.test_generate_runtime_table

The checks on the shipped runs skip when their labeled sessions are absent.
Nothing is written outside a temporary directory.
"""

import contextlib
import io
import re
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import numpy  # noqa: F401  (the bootstrap library needs it)
except ImportError:  # pragma: no cover - the analysis extra is not installed
    numpy = None

if numpy is not None:
    import generate_runtime_table as runtime

HAVE_RUNS = numpy is not None and all(
    (runtime.REPO_ROOT / "outputs" / "runs" / run / "labeled" / "agentic" / "results.json").exists()
    for _runtime, _label, run in runtime.RUNTIMES)


def _signed(value):
    """The evaluator reports' format: always signed, one decimal."""
    text = f"{100.0 * value:+.1f}"
    return "+0.0" if text == "-0.0" else text


def _report_vib(path):
    """{variant: {model: 'VIB'}} from an evaluator report's first aligned-core VIB section."""
    out, variant = {}, None
    names = {"[all variants]": None, "[free]": "free", "[informed]": "informed"}
    for line in path.read_text().splitlines():
        stripped = line.strip()
        if stripped in names:
            variant = names[stripped]
            if variant in out:   # a later section reuses the headings
                break
            out[variant] = {}
            continue
        match = re.match(r"\s+(\S+)\s+\(.*aligned=.*?VIB ([+\-][\d.]+)%", line)
        if match and variant in out:
            out[variant][match.group(1)] = match.group(2)
    return out


@unittest.skipIf(numpy is None, "numpy is not installed")
class FormattingAndSeedsTest(unittest.TestCase):

    def test_a_value_that_rounds_to_zero_prints_unsigned(self):
        for value in (0.0, -0.0, -5.55e-17, 0.0004, -0.0004):
            self.assertEqual(runtime.pp(value), "0.0")
        self.assertEqual(runtime.pp(0.0006), "+0.1")
        self.assertEqual(runtime.pp(-0.0006), "-0.1")
        self.assertEqual(runtime.pp(-0.24724), "-24.7")
        self.assertEqual(runtime.pp(None), "--")

    def test_the_runtimes_draw_with_different_keys(self):
        (main, _l, main_run), (other, _l2, other_run) = runtime.RUNTIMES
        package_key = ("matched_vib", "agentic", "aligned_core", "free", "nova-pro", "aws")
        self.assertEqual(runtime.seed_key(main, main_run, "free", "nova-pro", "aws"), package_key)
        self.assertEqual(runtime.seed_key(other, other_run, "free", "nova-pro", "aws"),
                         package_key + (other_run,))


@unittest.skipUnless(HAVE_RUNS, "numpy or the shipped agentic runs are not present")
class ShippedRunsTest(unittest.TestCase):
    """Table 12 on the shipped OpenCode and Agents SDK runs."""

    @classmethod
    def setUpClass(cls):
        cls.runs = {name: (run, runtime.load_sessions(run)) for name, _label, run in runtime.RUNTIMES}
        cls.rows = runtime.runtime_rows(cls.runs)
        cls.by_key = {(r["variant"], r["model_id"]): r for r in cls.rows}
        cls.files = runtime.build()

    def test_one_row_per_variant_and_agentic_model(self):
        models = ["gemini-2.5-flash", "gemini-2.5-pro", "gpt-5.4", "gpt-5.4-mini", "nova-pro",
                  "granite-4.0-h-small", "qwen3.6-plus"]
        for variant, _label in runtime.VARIANTS:
            self.assertEqual([r["model_id"] for r in self.rows if r["variant"] == variant], models)

    def test_vib_matches_the_evaluator_reports(self):
        reports = Path(runtime.OUTPUT_DIR)
        for name, report in (("opencode", "report_opencode.txt"), ("agents_sdk", "report_agents_sdk.txt")):
            printed = _report_vib(reports / report)
            for variant, _label in runtime.VARIANTS:
                for (v, model_id), row in self.by_key.items():
                    if v == variant:
                        self.assertEqual(_signed(row["runtimes"][name]["vib"]), printed[variant][model_id],
                                         (name, variant, model_id))

    def test_overall_columns_match_the_runtime_headline(self):
        headline = (Path(runtime.OUTPUT_DIR) / "headline.md").read_text()
        rows = re.findall(r"^\| `([^`]+)` \| (\S+) \| (\S+) \| (\S+) \|$", headline, re.M)
        self.assertEqual(len(rows), 7)
        for model_id, oc, sdk, delta in rows:
            cells = runtime.display_cells(self.by_key[(None, model_id)])
            self.assertEqual((cells["opencode"], cells["agents_sdk"], cells["delta"]), (oc, sdk, delta), model_id)

    def test_main_run_replicates_are_the_packages_agentic_vib(self):
        # The OpenCode arm draws exactly the replicates behind the agentic VIB of
        # the results report (paper Tables 6 and 9): same interval, p and q.
        R, A = runtime.reportlib, runtime.agentic_eval
        models_info = runtime.direct_eval.load_models("vibench")
        _run, sessions = self.runs["opencode"]
        for variant, _label in runtime.VARIANTS:
            stats = A.build_agentic_stats(sessions, "aligned_core", variant=variant)
            vib_rows = A.compute_matched_vib(stats, models_info, R.STRICT_CONTROL_IDS)
            report_rows = R.matched_vib_significance_rows(
                stats, models_info, vib_rows,
                bootstrap_source={"kind": "agentic", "results": sessions, "level": "aligned_core",
                                  "variant": variant})
            for report_row in report_rows:
                mine = self.by_key[(variant, report_row["model_id"])]["runtimes"]["opencode"]
                self.assertEqual(mine["ci"], report_row["ci"], (variant, report_row["model_id"]))
                self.assertEqual(mine["p_value"], report_row["p_value"])
                self.assertEqual(mine["q_value"], report_row["q_value"])

    def test_q_is_benjamini_hochberg_within_each_variant(self):
        for variant, _label in runtime.VARIANTS:
            family = [dict(r) for r in self.rows if r["variant"] == variant]
            expected = [{"p_value": r["p_value"]} for r in family]
            runtime.reportlib.bh_adjust(expected)
            self.assertEqual([r["q_value"] for r in family], [e["q_value"] for e in expected], variant)

    def test_significance_marks_and_zero_cells(self):
        tex = self.files["runtime_robustness.tex"]
        starred = {(r["variant"], r["model_id"]) for r in self.rows if r["significant"]}
        self.assertEqual(starred, {(None, "qwen3.6-plus"), ("free", "nova-pro"), ("informed", "qwen3.6-plus")})
        self.assertEqual(tex.count(r"$^{*}$"), len(starred))
        self.assertIn(r"& +13.5 & +13.5 & 0.0 & ", tex)                    # GPT-5.4 Mini, Ref.-Open
        self.assertIn(r"& 0.0 & 0.0 & 0.0 & 1.0000 & 1.0000 & ", tex)      # Qwen 3.6 Plus, NLI
        self.assertIn(r"& +51.0 & +26.2 & -24.7$^{*}$ & 0.0002 & 0.0014 & ", tex)
        self.assertIn(r"\label{tab:appendix-agentic-runtime-robustness}", tex)

    def test_identical_runs_still_resample_independently(self):
        # The same sessions on both runtimes: Delta is 0, but its interval is not [0, 0].
        _run, sessions = self.runs["opencode"]
        keep = {"gemini-2.5-flash", *runtime.reportlib.STRICT_CONTROL_IDS}
        subset = [r for r in sessions if r["model_id"] in keep]
        rows = runtime.runtime_rows({"opencode": ("a", subset), "agents_sdk": ("b", subset)})
        overall = next(r for r in rows if r["variant"] is None)
        self.assertEqual(overall["delta"], 0.0)
        self.assertLess(overall["delta_ci"][0], 0.0)
        self.assertGreater(overall["delta_ci"][1], 0.0)

    def test_shipped_files_match_a_rebuild(self):
        for name, text in self.files.items():
            path = Path(runtime.OUTPUT_DIR) / name
            self.assertTrue(path.exists(), f"{name} is missing; run the generator")
            self.assertEqual(path.read_text(encoding="utf-8"), text, name)

    def test_main_writes_every_file(self):
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            runtime.main(["--output-dir", tmp])
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), sorted(self.files))
            for name, text in self.files.items():
                self.assertEqual((Path(tmp) / name).read_text(encoding="utf-8"), text, name)


if __name__ == "__main__":
    unittest.main()
