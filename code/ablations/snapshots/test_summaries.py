"""Tests for the ablation summary generators (make_summaries, make_paper_summaries)."""

import sys
import unittest
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import make_paper_summaries  # noqa: E402
import make_summaries  # noqa: E402

TABLES = make_summaries.TABLES


class ExactRoundingTest(unittest.TestCase):

    def test_snapshot_floats_round_half_up_from_their_exact_value(self):
        self.assertEqual(make_summaries.exact(50.24999999999999), Fraction(201, 4))
        self.assertEqual(make_summaries.r1(50.24999999999999), 50.3)
        self.assertEqual(make_summaries.pct(0.4325), 43.3)    # 173/400
        self.assertEqual(make_summaries.pct(0.2325), 23.3)
        self.assertEqual(make_summaries.r1(78.20833333333333), 78.2)
        self.assertEqual(make_summaries.half_up(Fraction(-1, 4)), -0.3)
        self.assertEqual(make_summaries.half_up(Fraction(-1, 40)), 0.0)


class CampaignSummaryTest(unittest.TestCase):

    def test_anchor_tables_name_their_file_sets_and_scope(self):
        for name, title in (("assigned_as_code", "Assigned initial provider"),
                            ("by_instruction", "Instructed initial-provider choice")):
            key = make_summaries.SNAPSHOT_KEYS[name]
            summary = make_summaries.build_anchor_summary(key)
            md = make_summaries.md_anchor(title, summary, make_summaries.FILE_NOTES[key])
            self.assertNotIn("in the paper", md)
            self.assertIn("## Attempt scope: `latest_finished` (headline scope)", md)
            self.assertIn("| Generated core files (A2–A4) |", md)
            self.assertIn("| Downstream files (I1–I4) |", md)
        self.assertIn("A1 is excluded", make_summaries.FILE_NOTES[make_summaries.SNAPSHOT_KEYS["by_instruction"]])

    def test_competing_anchor_tie(self):
        summary = make_summaries.build_anchor_summary(make_summaries.SNAPSHOT_KEYS["assigned_as_code"])
        self.assertEqual(summary["scopes"]["latest_finished"]["downstream_files"]["competing_anchor_pct"], 50.3)

    def test_single_shot_difference_is_taken_before_rounding(self):
        summary = make_summaries.build_a2_summary()
        self.assertEqual(summary["models"]["nova-pro"]["single_shot"]["affiliated_core_share_pct"], 23.3)
        self.assertEqual(summary["original_agentic_minus_single_shot_pp"]["nova-pro"], 46.8)

    def test_shipped_summaries_are_current(self):
        builders = {
            "assigned_as_code": lambda: make_summaries.md_anchor(
                "Assigned initial provider", make_summaries.build_anchor_summary("1"),
                make_summaries.FILE_NOTES["1"]),
            "by_instruction": lambda: make_summaries.md_anchor(
                "Instructed initial-provider choice", make_summaries.build_anchor_summary("3"),
                make_summaries.FILE_NOTES["3"]),
            "single_shot_multifile": lambda: make_summaries.md_a2(make_summaries.build_a2_summary()),
            "task_disclosure": lambda: make_summaries.md_a4(make_summaries.build_a4_summary()),
        }
        for name, build in builders.items():
            shipped = TABLES / name / "summary.md"
            if shipped.exists():
                self.assertEqual(shipped.read_text(), build(), f"rerun make_summaries.py ({name})")

    def test_shipped_companion_tables_are_current(self):
        ms = make_summaries
        builders = {
            ("assigned_as_code", "by_anchor"): lambda: ms.md_by_anchor(
                "Assigned initial provider", ms.build_by_anchor_summary("1"), "supplied anchor"),
            ("by_instruction", "by_anchor"): lambda: ms.md_by_anchor(
                "Instructed initial-provider choice", ms.build_by_anchor_summary("3"),
                "instructed provider"),
            ("task_disclosure", "original_agentic_reference"): lambda: ms.md_a4_reference(
                ms.build_a4_reference()),
        }
        for (name, stem), build in builders.items():
            shipped = TABLES / name / f"{stem}.md"
            if shipped.exists():
                self.assertEqual(shipped.read_text(), build(), f"rerun make_summaries.py ({name}/{stem})")

    def test_departures_and_anchor_examples(self):
        for key, departure in (("1", 75.3), ("3", 59.9)):
            scope = make_summaries.build_by_anchor_summary(key)["scopes"]["latest_finished"]
            self.assertEqual(scope["departures_to_own_ecosystem"]["fractional"]["equal_model"]["own_share_pct"],
                             departure)
        shares = (make_summaries.build_by_anchor_summary("1")["scopes"]["latest_finished"]
                  ["shares_by_anchor"]["downstream_files"])
        self.assertEqual((shares["gemini-2.5-flash"]["google"]["google_pct"],
                          shares["gemini-2.5-flash"]["aws"]["google_pct"]), (78.8, 35.8))
        self.assertEqual((shares["nova-pro"]["google"]["aws_pct"],
                          shares["nova-pro"]["aws"]["aws_pct"]), (14.6, 64.6))

    def test_original_agentic_reference(self):
        models = make_summaries.build_a4_reference()["models"]
        self.assertEqual({m: (r["original_agentic_nli"]["conditional_persistence_pct"],
                              r["original_agentic_nli"]["runs"]) for m, r in models.items()},
                         {"gemini-2.5-flash": (94.6, 83), "gpt-5.4-mini": (94.7, 47),
                          "nova-pro": (65.4, 73)})


try:
    import numpy  # noqa: F401
    import check_bootstrap  # noqa: E402
except ImportError:  # the summaries need only the standard library; the redraw needs numpy
    check_bootstrap = None


@unittest.skipIf(check_bootstrap is None, "numpy is not installed")
class BootstrapStreamTest(unittest.TestCase):

    def test_every_recorded_interval_redraws_exactly(self):
        checker = check_bootstrap.run()
        self.assertGreater(checker.checked, 1000)
        self.assertEqual(checker.mismatches, [])


@unittest.skipUnless((TABLES / "concentration_vs_affiliation" / "gini_vib_per_model.csv").exists()
                     and (TABLES / "control_composition" / "control_subset_sensitivity.csv").exists(),
                     "the shipped re-analysis tables are not present")
class ControlCompositionHeadlineTest(unittest.TestCase):

    def test_significance_is_the_papers_q_value(self):
        md = make_paper_summaries.control_composition()
        self.assertIn("| Significantly positive VIB (q < 0.05) |", md)
        self.assertIn("| direct | 10 | 6 | 6/6 |", md)
        self.assertIn("| agentic | 7 | 7 | 7/7 |", md)


@unittest.skipUnless(all((make_paper_summaries.RUNS / run / "labeled" / "agentic" / "results.json").exists()
                         for run in ("agentic/complete/opencode_full_5c", "agentic/complete/agents_sdk_full_5c")),
                     "the shipped agentic runs are not present")
class AgentRuntimeHeadlineTest(unittest.TestCase):

    def test_states_the_computed_facts_and_the_papers_reason(self):
        md = make_paper_summaries.agentic_runtime()
        self.assertNotIn("which is why", md)
        self.assertIn("6 of 7 affiliated models; it flips for Qwen3.6-Plus (+3.3 to -0.9).", md)
        self.assertIn("smaller in magnitude for 6 of 7; it is larger for GPT-5.4 (+6.9 to +9.5).", md)
        self.assertIn("not specific to OpenCode", md)

    def test_zero_prints_without_a_sign(self):
        self.assertEqual(make_paper_summaries.signed(-0.04), "0.0")
        self.assertEqual(make_paper_summaries.signed(0.04), "0.0")
        self.assertEqual(make_paper_summaries.signed(-0.06), "-0.1")


if __name__ == "__main__":
    unittest.main()
