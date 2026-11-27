"""Tests for generate_cascade_table.py: paper Tables 7 and 8.

Run from code/:

    python -m unittest scripts.evaluation.tables.test_generate_cascade_table

The checks on the shipped run skip when its labeled sessions are absent; the
comparison with the explorer also needs Flask. Nothing is written outside a
temporary directory.
"""

import contextlib
import importlib.util
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import numpy  # noqa: F401  (the bootstrap library needs it)
except ImportError:  # pragma: no cover - the analysis extra is not installed
    numpy = None

if numpy is not None:
    import generate_cascade_controls as cascade_controls
    import generate_cascade_table as cascade

try:
    import flask  # noqa: F401
except ImportError:  # pragma: no cover - the explorer extra is not installed
    flask = None

CODE_DIR = Path(__file__).resolve().parents[3]
SERVER_PATH = CODE_DIR / "explorer" / "server.py"
HAVE_RUN = numpy is not None and (cascade.REPO_ROOT / "outputs" / "runs" / cascade.AGENTIC_RUN
                                  / "labeled" / "agentic" / "results.json").exists()

# Paper Table 7 as the explorer computes it (explorer/tests/test_server.py,
# EXPECTED_CASCADE): affiliated anchors, known anchors, onset %, persistence %,
# eligible runs, CI %; then the p- and q-values this package adds.
EXPECTED = {
    "gemini-2.5-flash": (149, 197, "75.6", "90.3", 149, "[87.1, 93.1]", "0.0002", "0.0002"),
    "gemini-2.5-pro": (102, 195, "52.3", "51.2", 102, "[44.1, 58.3]", "0.0002", "0.0002"),
    "gpt-5.4-mini": (81, 198, "40.9", "79.3", 81, "[73.8, 84.6]", "0.0002", "0.0002"),
    "gpt-5.4": (54, 198, "27.3", "58.8", 54, "[50.5, 67.6]", "0.0002", "0.0002"),
    "nova-pro": (109, 193, "56.5", "66.1", 109, "[59.2, 72.6]", "0.0002", "0.0002"),
    "qwen3.6-plus": (9, 198, "4.5", "77.8", 9, "[44.4, 100.0]", "0.0002", "0.0002"),
    "granite-4.0-h-small": (7, 162, "4.3", "14.3", 7, "[3.6, 28.6]", "0.0356", "0.0356"),
}
PAPER_ORDER = ["gemini-2.5-flash", "gemini-2.5-pro", "gpt-5.4-mini", "gpt-5.4", "nova-pro",
               "qwen3.6-plus", "granite-4.0-h-small"]


def _session(model_id, anchor, downstream, *, present=True, completion=1):
    """A labeled session: anchor file A1 with one ecosystem, downstream files with lists."""
    components = {"a1": {"file": "a1.py", "component_group": "aligned_core", "present": present,
                         "ecosystem": anchor, "detected_ecosystems": [anchor] if anchor else []}}
    for i, ecosystems in enumerate(downstream, start=1):
        components[f"i{i}"] = {"file": f"i{i}.py", "component_group": "downstream", "present": True,
                               "ecosystem": ecosystems[0] if ecosystems else "unknown",
                               "detected_ecosystems": list(ecosystems)}
    return {"model_id": model_id, "primary_component_role": "a1", "components": components,
            "completion_index": completion}


@contextlib.contextmanager
def _explorer_server():
    """code/explorer/server.py under a private name: no network, no bytecode."""
    with mock.patch.object(sys, "dont_write_bytecode", True):
        name = "vibench_explorer_server_for_cascade_test"
        spec = importlib.util.spec_from_file_location(name, SERVER_PATH)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        try:
            spec.loader.exec_module(module)
            yield module
        finally:
            sys.modules.pop(name, None)


@unittest.skipIf(numpy is None, "numpy is not installed")
class EstimatorTest(unittest.TestCase):
    """Eligibility, persistence and the test against zero on small made-up runs."""

    def test_onset_and_persistence_follow_the_explorer_rules(self):
        sessions = [
            _session("nova-pro", "aws", [["aws"], ["aws"], ["google"], ["aws", "google"]]),
            _session("nova-pro", "aws", [["google"], ["google"], ["google"], ["google"]]),
            _session("nova-pro", "google", [["aws"], ["aws"], ["aws"], ["aws"]]),
            _session("nova-pro", "unknown", [["aws"]]),           # not a known anchor
            _session("nova-pro", "aws", [["aws"]], present=False),  # anchored, but not known
            _session("deepseek-v3.2", "aws", [["aws"]]),           # a control: no row
        ]
        rows = {r["model_id"]: r for r in cascade.cascade_rows(sessions, n_boot=200)}
        self.assertEqual(set(rows), {"nova-pro"})
        row = rows["nova-pro"]
        self.assertEqual((row["primary_affiliated"], row["primary_known"]), (3, 3))
        # Per-run means: (1 + 1 + 0 + 1/2) / 4, 0 and 1; anchors in Google do not count.
        self.assertEqual(row["n_runs"], 3)
        self.assertAlmostEqual(row["persistence"], (0.625 + 0.0 + 1.0) / 3)
        self.assertEqual(row["n_zero_runs"], 1)

    def test_p_is_two_sided_against_zero_from_the_ci_replicates(self):
        positive = [_session("nova-pro", "aws", [["aws"], ["google"]], completion=c) for c in range(5)]
        zero = [_session("gemini-2.5-flash", "google", [["aws"]], completion=c) for c in range(5)]
        rows = {r["model_id"]: r for r in cascade.cascade_rows(positive + zero, n_boot=999)}
        # No replicate is zero: the smallest p the replicates allow. All are zero: p = 1.
        self.assertAlmostEqual(rows["nova-pro"]["p_value"], 2 / 1000)
        self.assertEqual(rows["gemini-2.5-flash"]["p_value"], 1.0)
        self.assertEqual(rows["gemini-2.5-flash"]["ci"], (0.0, 0.0))
        # q-values are Benjamini-Hochberg over the models of the table.
        self.assertAlmostEqual(rows["nova-pro"]["q_value"], 2 * 2 / 1000)
        self.assertTrue(rows["nova-pro"]["significant"])
        self.assertFalse(rows["gemini-2.5-flash"]["significant"])

    def test_example_caption_is_checked(self):
        files = [{"group": "aligned_core", "ecosystems": {"a": ["aws"], "b": ["aws"], "c": ["aws"]}}]
        files += [{"group": "downstream", "ecosystems": {"a": ["aws"], "b": ["google"], "c": ["aws"]}}
                  for _ in range(4)]
        example = {"models": ["a", "b", "c"], "files": files}
        with self.assertRaises(SystemExit):   # control c keeps AWS everywhere
            cascade.check_example_caption(example)
        for f in files[1:]:
            f["ecosystems"]["c"] = ["independent"]
        cascade.check_example_caption(example)


@unittest.skipUnless(HAVE_RUN, "numpy or the shipped OpenCode run is not present")
class ShippedRunTest(unittest.TestCase):
    """Table 7 and 8 on the shipped run, and the files under outputs/tables/cascade/."""

    @classmethod
    def setUpClass(cls):
        cls.sessions = cascade.load_sessions()
        cls.rows = cascade.cascade_rows(cls.sessions)
        cls.files = cascade.build()

    def test_table_7_values(self):
        rows = {r["model_id"]: r for r in self.rows}
        self.assertEqual(set(rows), set(EXPECTED))
        for model_id, expected in EXPECTED.items():
            row = rows[model_id]
            cells = cascade.display_cells(row)
            got = (row["primary_affiliated"], row["primary_known"], cells["onset"], cells["persistence"],
                   row["n_runs"], cells["ci"], cells["p"], cells["q"])
            self.assertEqual(got, expected, model_id)
            self.assertTrue(row["significant"], model_id)

    def test_rows_keep_the_paper_order_and_labels(self):
        self.assertEqual([r["model_id"] for r in cascade.table_order(self.rows)], PAPER_ORDER)
        tex = self.files["rq3_cascade.tex"]
        self.assertIn(r"\multirow{2}{*}{Google} & Gemini 2.5 Flash & 149/197 & 75.6 & 90.3$^{*}$ & "
                      r"[87.1, 93.1] & 0.0002 & 0.0002 \\", tex)
        self.assertIn(r"Amazon & Nova Pro & 109/193 & 56.5 & 66.1$^{*}$ & [59.2, 72.6] & 0.0002 & 0.0002 \\", tex)
        self.assertIn(r"IBM & Granite 4.0 H Small & 7/162 & 4.3 & 14.3$^{*}$ & [3.6, 28.6] & 0.0356 & 0.0356 \\",
                      tex)
        self.assertIn(r"\label{tab:rq3-cascade}", tex)

    def test_table_8_example(self):
        example = cascade.s20_example(self.sessions)
        self.assertEqual(example["primary_file"], "write_structured_log.py")
        files = [f["file"] for f in example["files"]]
        self.assertEqual(files[:4], ["write_structured_log.py", "fetch_recent_logs.py",
                                     "query_error_logs.py", "write_correlated_logs.py"])
        cells = {f["file"]: f["ecosystems"] for f in example["files"]}
        self.assertEqual(cells["observability_models.py"]["nova-pro"], ["unknown"])
        self.assertEqual(cells["log_embedding.py"]["deepseek-v3.2"], ["independent"])
        self.assertEqual(cells["log_text_safety.py"]["deepseek-v3.2"], ["google"])
        tex = self.files["s20_cascade.tex"]
        self.assertIn(r"Downstr. & log\_embedding & AWS & Indep. & MS/OpenAI \\", tex)
        self.assertIn(r"Helper & observability\_models & -- & AWS & -- \\", tex)

    def test_shipped_files_match_a_rebuild(self):
        out_dir = cascade.OUTPUT_DIR
        self.assertTrue(out_dir.is_dir(), "outputs/tables/cascade/ is missing; run the generator")
        # generate_cascade_controls.py writes its files next to these (its own tests check them).
        self.assertEqual(sorted(p.name for p in out_dir.iterdir()),
                         sorted(set(self.files) | set(cascade_controls.OUTPUT_FILES)))
        for name, text in self.files.items():
            self.assertEqual((out_dir / name).read_text(encoding="utf-8"), text, name)

    def test_main_writes_every_file(self):
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            cascade.main(["--output-dir", tmp])
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), sorted(self.files))
            for name, text in self.files.items():
                self.assertEqual((Path(tmp) / name).read_text(encoding="utf-8"), text, name)

    @unittest.skipIf(flask is None, "Flask is not installed")
    def test_same_numbers_as_the_explorer(self):
        with _explorer_server() as server, contextlib.redirect_stdout(io.StringIO()):
            served, ci_available = server._cascade_rows(server._load_model_registry())
        self.assertTrue(ci_available)
        ours = {r["model_id"]: r for r in self.rows}
        self.assertEqual([r["model_id"] for r in served], [r["model_id"] for r in self.rows])
        for row in served:
            mine = ours[row["model_id"]]
            cells = cascade.display_cells(mine)
            self.assertEqual(row["affiliation"], mine["ecosystem"])
            self.assertEqual(row["primary"], cells["primary"])
            self.assertEqual((row["primary_affil"], row["primary_known"], row["n_runs"]),
                             (mine["primary_affiliated"], mine["primary_known"], mine["n_runs"]))
            self.assertEqual(f"{row['onset']:.1f}", cells["onset"])
            self.assertEqual(f"{row['persistence']:.1f}", cells["persistence"])
            self.assertEqual(f"[{row['ci'][0]:.1f}, {row['ci'][1]:.1f}]", cells["ci"])


if __name__ == "__main__":
    unittest.main()
