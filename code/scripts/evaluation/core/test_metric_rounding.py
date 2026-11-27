"""Tests for the direct run report's VIB section."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import evaluate  # noqa: E402

REPORT = evaluate.RUNS_DIR / "direct" / "complete" / "full_5c" / "report.md"


@unittest.skipUnless(REPORT.exists(), "the shipped direct run report is not present")
class DirectReportTest(unittest.TestCase):

    def test_vib_section_has_no_magnitude_tags(self):
        text = REPORT.read_text(encoding="utf-8")
        section = text.split("## 3. Vertical Integration Bias Scores (VIB)", 1)[1].split("\n## ", 1)[0]
        for tag in ("[POSITIVE]", "[NEGATIVE]", "[~ZERO]"):
            self.assertNotIn(tag, section)
        self.assertIn("Point estimates only; this section runs no significance test.", section)
        # The explorer reads the estimates from these lines.
        self.assertIn("granite-4.0-h-small          → ibm             : VIB = +2.9%", section)


if __name__ == "__main__":
    unittest.main()
