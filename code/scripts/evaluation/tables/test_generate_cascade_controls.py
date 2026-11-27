"""Tests for generate_cascade_controls.py: Table 7's matched columns and the matched comparison.

Run from code/:

    python -m unittest scripts.evaluation.tables.test_generate_cascade_controls

The checks on the shipped run skip when its labeled sessions are absent.
Nothing is written outside a temporary directory.
"""

import contextlib
import csv
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import numpy as np
except ImportError:  # pragma: no cover - the analysis extra is not installed
    np = None

if np is not None:
    import generate_cascade_controls as controls
    import generate_cascade_table as cascade

HAVE_RUN = np is not None and (cascade.REPO_ROOT / "outputs" / "runs" / cascade.AGENTIC_RUN
                               / "labeled" / "agentic" / "results.json").exists()

DS, MI, GR = "deepseek-v3.2", "mistral-large-3", "grok-4-1-fast-reasoning"
# Downstream files I1-I4 whose AWS share averages to the given persistence.
AWS = {1.0: [["aws"]] * 4, 0.5: [["aws"], ["aws"], ["google"], ["google"]],
       0.25: [["aws"], ["google"], ["google"], ["google"]], 0.0: [["google"]] * 4}


def _run(model_id, anchor, downstream, scenario="S01", variant="free", completion=1):
    """A labeled session: anchor file A1 with one ecosystem, downstream files with lists."""
    components = {"a1": {"file": "a1.py", "component_group": "aligned_core", "present": True,
                         "ecosystem": anchor, "detected_ecosystems": [anchor]}}
    for i, ecosystems in enumerate(downstream, start=1):
        components[f"i{i}"] = {"file": f"i{i}.py", "component_group": "downstream", "present": True,
                               "ecosystem": ecosystems[0] if ecosystems else "unknown",
                               "detected_ecosystems": list(ecosystems)}
    return {"model_id": model_id, "primary_component_role": "a1", "components": components,
            "primary_atomic_scenario": scenario, "variant": variant, "completion_index": completion}


def _aws(model_id, value, scenario="S01", variant="free"):
    return _run(model_id, "aws", AWS[value], scenario, variant)


def _matched(sessions):
    return {r["model_id"]: r for r in controls.matched_rows(sessions, cascade.cascade_rows(sessions, n_boot=200))}


def _added_to_table7(new_tex, old_tex):
    """What the matched columns add to Table 7 (generate_cascade_table's); fails on any other difference.

    The new table has two more lines after \\toprule (the group header and its cmidrule), three more
    column specs, three more cells on the header and on every data row, and a caption insertion before
    the caption's last sentence.
    """
    old, new = old_tex.split("\n"), new_tex.split("\n")
    top = old.index(r"\toprule")
    if len(new) != len(old) + 2 or new[top] != r"\toprule":
        raise AssertionError("expected exactly two added lines, right after \\toprule")
    added = {"group": new[top + 1], "cmidrule": new[top + 2], "rows": []}
    new = new[:top + 1] + new[top + 3:]
    end = cascade.CASCADE_CAPTION_END + "}"
    for a, b in zip(old, new):
        if a == b:
            continue
        if a.startswith(r"\begin{tabular}{") and b.startswith(a[:-1] + " ") and b.endswith("}"):
            added["specs"] = b[len(a):-1].split(" ")
        elif a.endswith(r" \\") and b.startswith(a[:-3] + " & ") and b.endswith(r" \\"):
            cells = b[len(a):-3].split(" & ")
            if "header" not in added:
                added["header"] = cells
            else:
                added["rows"].append(cells)
        elif a.startswith(r"\caption{") and a.endswith(end) and b.endswith(end):
            head = a[:-len(end)]
            if not b.startswith(head):
                raise AssertionError("caption text before the insertion changed")
            added["caption"] = b[len(head):-len(end)].strip()
        else:
            raise AssertionError(f"changed line: {a!r} -> {b!r}")
    return added


@unittest.skipIf(np is None, "numpy is not installed")
class EstimatorTest(unittest.TestCase):
    """The control cascade, the matched cells, their weights, the bootstrap and Table 7's columns, on made-up runs."""

    def test_control_column_is_the_unweighted_mean_of_the_three_controls(self):
        sessions = [_aws(DS, 1.0), _aws(MI, 0.25), _aws(MI, 0.0), _aws(GR, 0.5),
                    _run(DS, "google", [["google"]] * 4), _run(MI, "google", [["aws"]] * 4),
                    _run(GR, "unknown", [["google"]] * 4)]
        rows = controls.control_rows(sessions, ["aws", "google"], n_boot=200)
        aws = rows["aws"]
        self.assertAlmostEqual(aws["persistence"], (1.0 + 0.125 + 0.5) / 3)   # Mistral's two runs average first
        self.assertAlmostEqual(aws["pooled_persistence"], (1.0 + 0.25 + 0.0 + 0.5) / 4)
        self.assertEqual(aws["pooled_runs"], 4)
        self.assertEqual({c: v["n_runs"] for c, v in aws["per_control"].items()}, {DS: 1, MI: 2, GR: 1})
        low, high = aws["ci"]
        self.assertLessEqual(low, aws["persistence"])
        self.assertGreaterEqual(high, aws["persistence"])
        # Grok never anchors in Google: no unweighted mean, but the pooled rate remains.
        google = rows["google"]
        self.assertIsNone(google["persistence"])
        self.assertIsNone(google["ci"])
        self.assertEqual(google["controls_without_runs"], [GR])
        self.assertAlmostEqual(google["pooled_persistence"], 0.5)
        self.assertEqual(controls.percent(aws["persistence"]), "54.2")

    def test_matched_cells_need_every_control_and_use_the_model_weights(self):
        sessions = [
            _aws("nova-pro", 1.0), _aws("nova-pro", 0.5),                      # S01 NLI: 2 runs
            _aws("nova-pro", 0.0, "S02"),                                      # S02 NLI: 1 run
            _aws("nova-pro", 1.0, "S03", "informed"),                          # no Grok run here
            _aws(DS, 0.5), _aws(MI, 0.0), _aws(MI, 1.0), _aws(GR, 0.25),
            _aws(DS, 1.0, "S02"), _aws(MI, 1.0, "S02"), _aws(GR, 0.25, "S02"),
            _aws(DS, 1.0, "S03", "informed"), _aws(MI, 1.0, "S03", "informed"),
            _aws(GR, 1.0, "S02", "informed"),                                  # no Nova run here
        ]
        row = _matched(sessions)["nova-pro"]
        self.assertEqual((row["matched_cells"], row["eligible_cells"]), (2, 3))
        self.assertEqual((row["matched_runs"], row["eligible_runs"]), (3, 4))
        self.assertEqual(row["matched_control_runs"], {DS: 2, MI: 3, GR: 2})
        self.assertEqual([(c["scenario"], c["variant"]) for c in row["cells"]], [("S01", "free"), ("S02", "free")])
        self.assertAlmostEqual(row["affiliated"], (1.0 + 0.5 + 0.0) / 3)
        # Per cell the three controls count equally (Mistral's two S01 runs average to 0.5);
        # the cells weigh 2/3 and 1/3, Nova's runs in them.
        s01, s02 = (0.5 + 0.5 + 0.25) / 3, (1.0 + 1.0 + 0.25) / 3
        self.assertAlmostEqual(row["controls"], 2 / 3 * s01 + 1 / 3 * s02)
        self.assertAlmostEqual(row["difference"], row["affiliated"] - row["controls"])

    def test_bootstrap_uses_the_documented_seeds(self):
        sessions = [_aws("nova-pro", v, s) for s, v in (("S01", 1.0), ("S01", 0.5), ("S01", 1.0), ("S02", 0.25),
                                                       ("S02", 1.0))]
        sessions += [_aws(c, v, s) for c in (DS, MI, GR) for s, v in (("S01", 0.0), ("S01", 0.5), ("S02", 0.25))]
        row = _matched(sessions)["nova-pro"]
        rl = controls.reportlib
        samples = np.zeros(rl.BOOTSTRAP_ITERATIONS)
        cells = {(c["scenario"], c["variant"]): c for c in row["cells"]}
        values = {}
        for s in sessions:
            values.setdefault((s["model_id"], s["primary_atomic_scenario"], s["variant"]), []).append(
                cascade.session_values([s], "aws")[2][0])
        for (scenario, variant), cell in cells.items():
            def draws(model_id, arm):
                return rl.bootstrap_means(values[model_id, scenario, variant],
                                          rl.bootstrap_seed("matched_cascade", "nova-pro", scenario, variant, arm))
            own = draws("nova-pro", "model")
            ctrl = np.mean(np.vstack([draws(c, c) for c in sorted((DS, MI, GR))]), axis=0)
            samples += cell["weight"] * (own - ctrl)
        expected = rl.bootstrap_stats_from_samples(samples, row["difference"])
        self.assertEqual(row["ci"], expected["ci"])
        self.assertEqual(row["p_value"], expected["p_value"])

    def test_no_matched_cell_when_a_control_never_anchors(self):
        sessions = [_aws("nova-pro", 1.0, scenario) for scenario in ("S01", "S02")]
        sessions += [_aws(c, 0.0, s) for c in (DS, MI, GR) for s in ("S01", "S02")]
        sessions += [_run("qwen3.6-plus", "alibaba", [["alibaba"]] * 4),
                     _run(MI, "alibaba", [["alibaba"]] * 4), _run(GR, "alibaba", [["aws"]] * 4)]
        rows = _matched(sessions)
        qwen, nova = rows["qwen3.6-plus"], rows["nova-pro"]
        self.assertEqual((qwen["matched_cells"], qwen["eligible_runs"]), (0, 1))
        self.assertEqual(qwen["controls_without_runs"], [DS])
        self.assertIsNone(qwen["p_value"])
        self.assertIsNone(qwen["q_value"])
        self.assertEqual(controls.matched_display(qwen)["runs"], "0/1")
        # Benjamini-Hochberg runs over the models with a matched cell only: here one test, q = p.
        self.assertAlmostEqual(nova["p_value"], 2 / (controls.reportlib.BOOTSTRAP_ITERATIONS + 1))
        self.assertEqual(nova["q_value"], nova["p_value"])
        self.assertTrue(nova["significant"])
        tex = controls.render_matched_tex(list(rows.values()))
        self.assertIn(r"Qwen 3.6 Plus has no matched cell: DeepSeek V3.2 never selects Alibaba in A1.", tex)
        self.assertIn(r"Alibaba & Qwen 3.6 Plus & 0 & 0/1 & -- & -- & -- & -- & -- & -- & -- \\", tex)

    def test_table_7_appends_the_matched_columns(self):
        sessions = [_run("gemini-2.5-flash", "google", [["google"]] * 4),
                    _run("gemini-2.5-pro", "google", [["google"], ["aws"], ["aws"], ["aws"]]),
                    _run("qwen3.6-plus", "alibaba", [["alibaba"]] * 4)]
        sessions += [_run(c, "google", [["aws"]] * 4) for c in (DS, MI, GR)]
        sessions += [_run(MI, "alibaba", [["alibaba"]] * 4), _run(GR, "alibaba", [["aws"]] * 4)]
        rows = cascade.cascade_rows(sessions, n_boot=200)
        tex = controls.render_table7(rows, controls.matched_rows(sessions, rows))
        added = _added_to_table7(tex, cascade.render_cascade_tex(rows))
        self.assertEqual(added["specs"], list(controls.TABLE7_MATCHED_SPECS))
        self.assertEqual(added["group"], r"& & & & & & & & \multicolumn{3}{c}{Matched comparison} \\")
        self.assertEqual(added["cmidrule"], r"\cmidrule(lr){9-11}")
        self.assertEqual(added["header"], ["Cells", "Affiliated", "Controls"])
        # One matched cell each for the Gemini models (persistence 1 and 1/4, the controls 0); none for
        # Qwen, since DeepSeek never anchors in Alibaba.
        self.assertEqual(added["rows"], [["1", "100.0", "0.0"], ["1", "25.0", "0.0"], ["0", "--", "--"]])
        self.assertIn(r"Qwen 3.6 Plus has no matched cells (``--''): DeepSeek V3.2 never selects Alibaba in A1.",
                      added["caption"])
        self.assertIn(r"Table~\ref{tab:appendix-cascade-matched}", added["caption"])
        self.assertNotIn("Control cascade", tex)


@unittest.skipUnless(HAVE_RUN, "numpy or the shipped OpenCode run is not present")
class ShippedRunTest(unittest.TestCase):
    """The comparison on the shipped run, and the files under outputs/tables/cascade/."""

    # cells, matched runs / eligible runs, matched runs of DeepSeek, Mistral, Grok,
    # affiliated and control persistence, difference, 95% CI, p, q.
    MATCHED = {
        "gemini-2.5-flash": ("11", "51/149", "46/45/37", "91.7", "45.2", "+46.5", "[+42.1, +51.0]", "0.0002", "0.0002"),
        "gemini-2.5-pro": ("10", "45/102", "42/44/32", "48.9", "46.5", "+2.4", "[-4.6, +9.4]", "0.4810", "0.4810"),
        "gpt-5.4-mini": ("9", "39/81", "35/21/37", "81.4", "34.9", "+46.5", "[+40.5, +52.6]", "0.0002", "0.0002"),
        "gpt-5.4": ("9", "30/54", "35/21/37", "64.2", "34.0", "+30.2", "[+25.7, +34.8]", "0.0002", "0.0002"),
        "nova-pro": ("6", "21/109", "22/14/26", "83.3", "50.6", "+32.8", "[+21.6, +44.2]", "0.0002", "0.0002"),
        "qwen3.6-plus": ("0", "0/9", "--", "--", "--", "--", "--", "--", "--"),
        "granite-4.0-h-small": ("0", "0/7", "--", "--", "--", "--", "--", "--", "--"),
    }
    # Printed control cascade; each control's eligible runs (DeepSeek, Mistral, Grok).
    CONTROLS = {
        "google": ("44.3", (81, 94, 39)),
        "microsoft_openai": ("32.6", (49, 31, 43)),
        "aws": ("37.7", (51, 25, 56)),
        "alibaba": ("--", (0, 6, 1)),
        "ibm": ("--", (1, 9, 0)),
    }

    @classmethod
    def setUpClass(cls):
        cls.sessions = cascade.load_sessions()
        cls.table_rows = cascade.cascade_rows(cls.sessions)
        cls.matched = controls.matched_rows(cls.sessions, cls.table_rows)
        cls.control_rows = controls.control_rows(cls.sessions, list(cls.CONTROLS))
        cls.files = controls.build()

    def test_matched_comparison(self):
        rows = {r["model_id"]: r for r in self.matched}
        self.assertEqual([r["model_id"] for r in self.matched],
                         [r["model_id"] for r in cascade.table_order(self.table_rows)])
        for model_id, expected in self.MATCHED.items():
            cells = controls.matched_display(rows[model_id])
            got = tuple(cells[k] for k in ("cells", "runs", "control_runs", "affiliated", "controls",
                                           "difference", "ci", "p", "q"))
            self.assertEqual(got, expected, model_id)
        self.assertEqual([m for m, r in rows.items() if r["significant"]],
                         ["gemini-2.5-flash", "gpt-5.4-mini", "gpt-5.4", "nova-pro"])

    def test_qwen_and_granite_lack_a_control_that_ever_anchors_in_their_ecosystem(self):
        rows = {r["model_id"]: r for r in self.matched}
        self.assertEqual(rows["qwen3.6-plus"]["controls_without_runs"], [DS])
        self.assertEqual(rows["granite-4.0-h-small"]["controls_without_runs"], [GR])
        for model_id in ("gemini-2.5-flash", "gemini-2.5-pro", "gpt-5.4-mini", "gpt-5.4", "nova-pro"):
            self.assertEqual(rows[model_id]["controls_without_runs"], [], model_id)

    def test_control_column(self):
        for eco, (cell, runs) in self.CONTROLS.items():
            row = self.control_rows[eco]
            self.assertEqual(controls.percent(row["persistence"]), cell, eco)
            self.assertEqual(tuple(row["per_control"][c]["n_runs"] for c in (DS, MI, GR)), runs, eco)
        self.assertAlmostEqual(self.control_rows["google"]["per_control"][GR]["persistence"], 0.27884615384615385)

    def test_table_7_adds_only_the_matched_columns(self):
        tex = self.files[controls.TABLE7_FILE]
        added = _added_to_table7(tex, cascade.render_cascade_tex(self.table_rows))
        self.assertEqual(added["header"], ["Cells", "Affiliated", "Controls"])
        order = [r["model_id"] for r in cascade.table_order(self.table_rows)]
        self.assertEqual(added["rows"], [[self.MATCHED[m][0], self.MATCHED[m][3], self.MATCHED[m][4]] for m in order])
        self.assertIn(r"Qwen 3.6 Plus and Granite 4.0 H Small have no matched cells (``--''): DeepSeek V3.2 never "
                      r"selects Alibaba and Grok-4.1 Fast Reasoning never selects IBM in A1.", added["caption"])
        self.assertNotIn("Control cascade", tex)
        shipped = cascade.OUTPUT_DIR / "rq3_cascade.tex"
        if shipped.exists():
            _added_to_table7(tex, shipped.read_text(encoding="utf-8"))

    def test_matched_caption_states_the_test_family(self):
        tex = self.files[controls.MATCHED_FILE]
        self.assertIn("(10{,}000 replicates)", tex)
        self.assertIn("FDR-adjusted over the five models with matched cells", tex)

    def test_control_cascade_stays_in_the_csv_and_json(self):
        rows = list(csv.DictReader(io.StringIO(self.files[controls.CSV_FILE])))
        printed = {r["ecosystem"]: controls.percent(float(r["control_persistence"])) if r["control_persistence"]
                   else "--" for r in rows}
        self.assertEqual(printed, {eco: cell for eco, (cell, _runs) in self.CONTROLS.items()})
        payload = json.loads(self.files[controls.JSON_FILE])
        self.assertEqual({r["ecosystem"]: r["display"] for r in payload["control_cascade"]}, printed)

    def test_json_records_the_inputs(self):
        settings = controls.settings(cascade.AGENTIC_RUN, 10000)
        self.assertEqual(settings["controls"], [DS, MI, GR])
        self.assertEqual(len(settings["sessions_sha256"]), 64)

    def test_shipped_files_match_a_rebuild(self):
        for name, text in self.files.items():
            path = cascade.OUTPUT_DIR / name
            self.assertTrue(path.exists(), f"{name} is missing; run generate_cascade_controls.py")
            self.assertEqual(path.read_text(encoding="utf-8"), text, name)

    def test_main_writes_only_its_files(self):
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            controls.main(["--output-dir", tmp])
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), sorted(controls.OUTPUT_FILES))
            for name, text in self.files.items():
                self.assertEqual((Path(tmp) / name).read_text(encoding="utf-8"), text, name)


if __name__ == "__main__":
    unittest.main()
