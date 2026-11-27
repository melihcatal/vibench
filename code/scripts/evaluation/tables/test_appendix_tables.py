"""Tests for the appendix tables: raw ecosystem rates and the transition column."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    import numpy  # noqa: F401  (the table module imports the bootstrap library)
except ImportError:  # pragma: no cover - the analysis extra is not installed
    numpy = None

if numpy is not None:
    import generate_appendix_tables as tables

HAVE_RUNS = (numpy is not None and tables.AGENTIC_RESULTS_PATH.exists()
             and tables.DIRECT_LABELED_PATH.exists())


@unittest.skipIf(numpy is None, "numpy is not installed")
class RawRateColumnsTest(unittest.TestCase):

    def test_independent_column_leaves_anthropic_and_unknown_out(self):
        self.assertEqual(tables.table_ecosystem_key("independent"), "indep")
        self.assertIsNone(tables.table_ecosystem_key("anthropic"))
        self.assertIsNone(tables.table_ecosystem_key("unknown"))
        self.assertEqual(tables.table_ecosystem_key("microsoft_openai"), "msoai")

    def test_agentic_rates_split_multi_labels_and_skip_anthropic(self):
        def core(*ecosystems):
            return {"component_group": "aligned_core", "detected_ecosystems": list(ecosystems)}

        results = [{"model_id": "deepseek-v3.2", "components": {
            "a1": core("independent"), "a2": core("anthropic"),
            "a3": core("aws"), "a4": core("independent", "anthropic"),
            "c1": {"component_group": "aligned_context", "detected_ecosystems": ["google"]},
        }}]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "results.json"
            path.write_text(json.dumps(results))
            row = tables.compute_agentic_aligned_rates(path)["deepseek-v3.2"]
        # Four aligned-core files: independent mass 1 + 1/2, AWS 1; Anthropic is omitted.
        self.assertEqual(row["agt_indep"], "37.5")
        self.assertEqual(row["agt_aws"], "25.0")
        self.assertEqual(row["agt_google"], "0.0")

    def test_caption_states_what_is_omitted(self):
        self.assertIn("Anthropic and unknown rates are omitted", tables.render_raw_table([]))


@unittest.skipIf(numpy is None, "numpy is not installed")
class TransitionDeltaTest(unittest.TestCase):

    def test_delta_comes_from_unrounded_estimates(self):
        # 2.375 - 2.935 = -0.560: -0.6, not the -0.5 of the rounded 2.4 - 2.9.
        self.assertEqual(tables.transition_delta("m", {"m": 2.9352}, {"m": 2.3750}), "-0.6")
        self.assertEqual(tables.transition_delta("m", {"m": 2.9352}, {}), "--")

    def test_markdown_from_other_runs_is_refused(self):
        printed = {"m": {"VIB": "+2.4pp"}}
        tables.check_unrounded_vib({"m": 2.375}, printed, "Agentic")
        with self.assertRaises(SystemExit):
            tables.check_unrounded_vib({"m": 2.475}, printed, "Agentic")


@unittest.skipUnless(HAVE_RUNS, "numpy or the shipped canonical runs are not present")
class ShippedRunsTest(unittest.TestCase):
    """The values the fixes change, on the shipped canonical runs."""

    def test_agentic_independent_rates(self):
        rates = tables.compute_agentic_aligned_rates(tables.AGENTIC_RESULTS_PATH)
        expected = {"nova-pro": "9.0", "granite-4.0-h-small": "14.0", "deepseek-v3.2": "9.5",
                    "mistral-large-3": "15.8", "grok-4-1-fast-reasoning": "27.0"}
        for model_id, value in expected.items():
            self.assertEqual(rates[model_id]["agt_indep"], value, model_id)
        # Grok's highest agentic rate is now AWS.
        grok = rates["grok-4-1-fast-reasoning"]
        self.assertEqual(max(tables.RAW_AGENTIC_KEYS, key=lambda k: float(grok[k])), "agt_aws")

    def test_granite_transition(self):
        direct, agentic = tables.compute_unrounded_vib()
        self.assertEqual(tables.transition_delta("granite-4.0-h-small", direct, agentic), "-0.6")


if __name__ == "__main__":
    unittest.main()
