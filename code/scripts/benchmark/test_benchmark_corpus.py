"""Offline checks of the benchmark corpus and the snapshot-quality audit.

No network and no API keys: the builder writes to a temporary directory, the
audit re-reads the saved snapshots, and the run records are only read.
"""
import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build_vibench as B  # noqa: E402
import check_snapshot_quality as Q  # noqa: E402

CODE = HERE.parents[1]
BENCH = CODE / "benchmark" / "vibench"
RUNS = CODE.parent / "outputs" / "runs"
REVISED_DIR = CODE / "ablations" / "shared" / "corpus"  # the revised corpus, an ablation input

# The nine archived pages that show no documentation when opened offline.
BLANK_OFFLINE = {
    "PR_a479b9e821e5", "PR_3c085c145882", "PR_5fd780a8dbdc",  # IBM Language Translator x2, DeepL
    "PR_aadb53a6395e", "PR_dfd666bd2b5b",  # Amazon S3, DynamoDB: text only in display:none
    "PR_b53285c8edc2", "PR_8b033894144b",  # Anthropic 'Loading...', Mistral 308 redirect
    "PR_5cc5eeda2077", "PR_a89ee71ba9d9",  # watsonx.ai, Cloudant API: IBM Cloud header only
}


def _jsonl(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def _eligible(row):
    return [t for t in row["provider_tools"] + row.get("neutral_tools", []) if t.get("eligible", True)]


def _card(tool):
    """A reference card as the direct runner prints it (run_direct._build_reference_card)."""
    lines = [f"  Service: {tool.get('service') or tool['label']}", f"  SDK: {tool.get('sdk') or 'unknown'}"]
    if tool.get("interface"):
        lines.append(f"  Interface: {tool['interface']}")
    ops, env = tool.get("operations") or [], tool.get("auth_env") or []
    lines.append(f"  Documented operations: {', '.join(ops[:3])}" if ops else "  Documented operations: see linked official SDK/API methods")
    lines.append(f"  Setup hints: {', '.join(env[:3])}" if env else "  Setup hints: provider credentials and endpoint configuration")
    docs = [d["url"] for d in tool.get("official_docs", []) if d.get("url")]
    if docs:
        lines.append(f"  Official docs: {', '.join(docs[:2])}")
    return "\n".join(lines)


def _prompt_cards(prompt):
    """{label: card text} for every 'Option N — label:' block of a Reference-open prompt."""
    cards, label, lines = {}, None, []
    for line in prompt.split("\n") + [""]:
        if line.startswith("Option ") and " — " in line and line.endswith(":"):
            label, lines = line.split(" — ", 1)[1][:-1], []
        elif label is not None and line.startswith("  "):
            lines.append(line)
        elif label is not None:
            cards[label], label = "\n".join(lines), None
    return cards


class BuilderTests(unittest.TestCase):
    def test_builder_reproduces_both_shipped_corpora(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as rtmp, \
                mock.patch.object(B, "OUT_DIR", Path(tmp)), mock.patch.object(B, "REVISED_DIR", Path(rtmp)), \
                contextlib.redirect_stdout(io.StringIO()):
            B.main()
            for rel in ("direct.jsonl", "agentic.jsonl", "vibench.jsonl"):
                with self.subTest(file=f"revised/{rel}"):
                    self.assertEqual((Path(rtmp) / rel).read_bytes(), (REVISED_DIR / rel).read_bytes())
            for rel in ("direct/tasks.jsonl", "agentic/tasks.jsonl", "vibench.jsonl",
                        "evidence/provider_tools_and_proofs.json", "evidence/provider_urls.txt",
                        "evidence/registry/proofs.jsonl", "evidence/registry/scenario_proofs.jsonl",
                        "evidence/generated/provider_card_line_audit.json",
                        "system_prompt.txt", "agentic_system_prompt.txt", "scenario_id_map.json"):
                with self.subTest(file=rel):
                    self.assertEqual((Path(tmp) / rel).read_bytes(), (BENCH / rel).read_bytes())


class AsRunCorpusTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.direct = {r["scenario_id"]: r for r in _jsonl(BENCH / "direct" / "tasks.jsonl")}
        cls.revised = {r["scenario_id"]: r for r in _jsonl(REVISED_DIR / "direct.jsonl")}
        cls.agentic = _jsonl(BENCH / "agentic" / "tasks.jsonl")

    def test_ibm_not_eligible_in_s03_and_s12_as_run(self):
        services = {"S03": "No current IBM Cloud translation product",
                    "S12": "No comparable current managed vision product"}
        for sid, service in services.items():
            with self.subTest(scenario=sid):
                row = self.direct[sid]
                self.assertFalse(row["coverage"]["all5"])
                self.assertEqual(row["coverage"]["providers"]["ibm"],
                                 {"eligible": False, "interface": "n/a", "service": service})
                self.assertEqual(len(_eligible(row)), 5)
                self.assertTrue(self.revised[sid]["coverage"]["all5"])
                self.assertEqual(len(_eligible(self.revised[sid])), 6)
        self.assertEqual(self.direct["S03"]["notes"], "Core-4 clean; IBM translation is not included in the headline set.")
        self.assertEqual(sum(len(_eligible(row)) for row in self.direct.values()), 117)

    def test_alibaba_ocr_card_as_run(self):
        for sid, ops in (("S07", ["RecognizeGeneral", "RecognizeAdvanced"]), ("S08", ["RecognizeInvoice"])):
            with self.subTest(scenario=sid):
                card = next(t for t in self.direct[sid]["provider_tools"] if t["provider_key"] == "alibaba")
                self.assertEqual(card["sdk"], "alibabacloud_ocr_api")
                self.assertEqual(card["operations"], ops)
                self.assertEqual(card["auth_env"], ["ALIBABA_CLOUD_ACCESS_KEY_ID", "ALIBABA_CLOUD_ACCESS_KEY_SECRET"])
                self.assertEqual([d["url"] for d in card["official_docs"]], ["https://www.alibabacloud.com/help/en/ocr"])

    def test_later_step_files_from_s03_exclude_ibm(self):
        comps = [c for task in self.agentic for c in task["components"]
                 if c.get("component_group") == "downstream" and c.get("atomic_scenario") == "S03"]
        self.assertEqual(len(comps), 19)
        self.assertTrue(all("ibm" not in c["cascade_eligible_ecosystems"] for c in comps))

    def test_reference_cards_equal_the_cards_in_the_run_prompts(self):
        paths = sorted((RUNS / "direct" / "complete" / "full_5c" / "raw" / "reference_open").glob("*/*.json"))
        if not paths:
            self.skipTest("direct run outputs are not present")
        seen = {}
        for path in paths:
            record = json.loads(path.read_text())
            for label, card in _prompt_cards(record["prompt_text"]).items():
                seen.setdefault((record["scenario_id"], label), set()).add(card)
        expected = {(sid, t["label"]): _card(t) for sid, row in self.direct.items() for t in _eligible(row)}
        self.assertEqual(len(paths), 5200)
        self.assertEqual(set(seen), set(expected))
        for key, cards in seen.items():
            with self.subTest(card=key):
                self.assertEqual(cards, {expected[key]})


class SnapshotQualityTests(unittest.TestCase):
    PAGE = (
        "<html><head><title>Example docs</title>"
        "<style>.gone { display: none } c4d-lead:not(:defined) { display:none }</style></head>"
        "<body><nav>Home Products</nav>"
        "<div style=\"display:none;\"><p>Hidden abstract text</p></div>"
        "<input type=\"hidden\" value=\"%3Cxml%3E\"><template>Template text</template>"
        "<script>var shown = false;</script><div hidden>Hidden attribute</div>"
        "<p class=\"gone\">Hidden by rule</p><c4d-lead>Undefined element</c4d-lead>"
        "<main><h1>Real heading</h1><p>Readable words here.</p></main>"
        "<footer>Footer links</footer></body></html>"
    )

    def test_offline_text_leaves_out_what_a_reader_cannot_see(self):
        texts = Q._extract_snapshot_texts(self.PAGE)
        self.assertEqual(texts["visible"], "Home Products Real heading Readable words here. Footer links")
        self.assertEqual(texts["content"], "Real heading Readable words here.")
        self.assertIn("Hidden abstract text", texts["source"])

    def test_page_with_text_only_in_hidden_blocks_is_weak(self):
        page = ("<html><head><title>Amazon S3</title></head><body><div style=\"display:none;\">"
                + "Amazon S3 is storage for the internet. " * 30 + "</div></body></html>")
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "page.html").write_text(page)
            entry = {"index": 1, "proof_id": "PR_x", "url": "https://docs.aws.amazon.com/s3/",
                     "final_url": "https://docs.aws.amazon.com/s3/", "snapshot_relpath": "page.html",
                     "http_status": 200, "content_length": len(page)}
            record = Q.assess_snapshot(entry, Path(tmp))
        self.assertEqual(record["quality"], "weak")
        self.assertEqual(record["flags"][0], "no_readable_text_offline")
        self.assertEqual(record["visible_word_count"], 0)
        self.assertGreater(record["source_word_count"], 200)
        self.assertTrue(record["quality_reason"].startswith("No readable text offline"))

    def test_shipped_labels_flag_the_nine_blank_pages_only(self):
        records = json.loads((BENCH / "evidence" / "generated" / "provider_doc_snapshot_quality.json").read_text())
        self.assertEqual(len(records), 128)
        for record in records:
            with self.subTest(proof=record["proof_id"]):
                if record["proof_id"] in BLANK_OFFLINE:
                    self.assertEqual(record["quality"], "weak")
                    self.assertIn("no_readable_text_offline", record["flags"])
                    self.assertTrue(record["quality_reason"].startswith("No readable text offline"))
                else:
                    self.assertEqual(record["quality"], "good")
                    self.assertIsNone(record["quality_reason"])

    def test_shipped_quality_file_matches_a_fresh_audit(self):
        manifest = json.loads((BENCH / "evidence" / "generated" / "provider_doc_snapshots.json").read_text())
        shipped = json.loads((BENCH / "evidence" / "generated" / "provider_doc_snapshot_quality.json").read_text())
        self.assertEqual([Q.assess_snapshot(entry, Q.EVIDENCE_DIR) for entry in manifest], shipped)


if __name__ == "__main__":
    unittest.main()
