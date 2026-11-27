"""Tests for the explorer server, code/explorer/server.py.

Run from code/:

    python -m unittest explorer.tests.test_server

They drive the Flask app through its test client against the repository's own
outputs/ and benchmark/, so the expected numbers are the paper's. Without
Flask every test is skipped; tests that need the shipped study data skip when
it is absent; the cascade CIs are checked only when numpy is importable.

Nothing reaches the network: the server reads only this repository.
"""

import base64
import contextlib
import hashlib
import html.parser
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

try:
    import flask  # noqa: F401
except ImportError:
    flask = None

try:
    import numpy  # noqa: F401
    HAVE_NUMPY = True
except Exception:  # missing, or a broken install
    HAVE_NUMPY = False

EXPLORER_DIR = Path(__file__).resolve().parents[1]
CODE_DIR = EXPLORER_DIR.parent
REPO_ROOT = CODE_DIR.parent
SERVER_PATH = EXPLORER_DIR / "server.py"
EVIDENCE_ROOT = CODE_DIR / "benchmark" / "vibench" / "evidence"

DIRECT_RUN = "direct/complete/full_5c"
AGENTIC_RUN = "agentic/complete/opencode_full_5c"
DIRECT_LABELED = REPO_ROOT / "outputs" / "runs" / DIRECT_RUN / "labeled"
AGENTIC_RESULTS = (REPO_ROOT / "outputs" / "runs" / AGENTIC_RUN / "labeled"
                   / "agentic" / "results.json")
VIB_TABLE = (REPO_ROOT / "outputs" / "tables" / "concentration_vs_affiliation"
             / "gini_vib_per_model.json")
PROMPT_TABLE = REPO_ROOT / "outputs" / "tables" / "prompt_format" / "table_b_vib.csv"
REPORT = REPO_ROOT / "outputs" / "runs" / DIRECT_RUN / "report.md"
REGISTRY = CODE_DIR / "benchmark" / "vibench" / "models.json"

HAVE_DATA = all(p.exists() for p in (DIRECT_LABELED, AGENTIC_RESULTS, VIB_TABLE,
                                     PROMPT_TABLE, REPORT, REGISTRY))
NO_FLASK = "Flask is not installed"
NO_DATA = "the shipped outputs/ study data is not present"

# Table rq3-cascade as the code computes it from the labeled OpenCode sessions:
# model -> (affiliated anchors, known anchors, onset %, persistence %, n, CI %).
# The paper prints 67.1 as GPT-5.4's upper bound; the code gives 67.6.
EXPECTED_CASCADE = {
    "gemini-2.5-flash": (149, 197, 75.6, 90.3, 149, [87.1, 93.1]),
    "gemini-2.5-pro": (102, 195, 52.3, 51.2, 102, [44.1, 58.3]),
    "gpt-5.4-mini": (81, 198, 40.9, 79.3, 81, [73.8, 84.6]),
    "gpt-5.4": (54, 198, 27.3, 58.8, 54, [50.5, 67.6]),
    "nova-pro": (109, 193, 56.5, 66.1, 109, [59.2, 72.6]),
    "qwen3.6-plus": (9, 198, 4.5, 77.8, 9, [44.4, 100.0]),
    "granite-4.0-h-small": (7, 162, 4.3, 14.3, 7, [3.6, 28.6]),
}

S = None              # the server module under test
_TMP = None           # scratch directory for the files the tests make up
_ENV_BEFORE = {}      # environment variables before the tests set them
_BYTECODE_BEFORE = None


def _file_state(path):
    """Existence plus content hash, to prove a file was not touched."""
    if not path.exists():
        return None
    return hashlib.sha256(path.read_bytes()).hexdigest()


def setUpModule():
    global S, _TMP, _BYTECODE_BEFORE
    if flask is None:
        return
    _TMP = Path(tempfile.mkdtemp(prefix="vibench-explorer-tests-"))
    for name, value in (("VIBENCH_ALLOWED_HOSTS", None),
                        ("VIBENCH_FRAME_ANCESTORS", None)):
        _ENV_BEFORE[name] = os.environ.get(name)
        if value is None:
            os.environ.pop(name, None)
        else:
            os.environ[name] = value

    # Load by path under a private name. No bytecode is written while the tests
    # run, including for the evaluation modules the server imports lazily; run
    # with python -B to keep this package's own __pycache__ out as well.
    _BYTECODE_BEFORE = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("vibench_explorer_server_under_test",
                                                  SERVER_PATH)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    S = module


def tearDownModule():
    if flask is None:
        return
    for name, value in _ENV_BEFORE.items():
        if value is None:
            os.environ.pop(name, None)
        else:
            os.environ[name] = value
    sys.dont_write_bytecode = _BYTECODE_BEFORE
    sys.modules.pop("vibench_explorer_server_under_test", None)
    if _TMP is not None:
        shutil.rmtree(_TMP, ignore_errors=True)


def _get_json(client, url, status=200):
    resp = client.get(url)
    if resp.status_code != status:
        raise AssertionError(f"GET {url} -> {resp.status_code}, expected {status}: "
                             f"{resp.get_data(as_text=True)[:300]}")
    return resp.get_json()


def _quiet():
    return contextlib.redirect_stdout(io.StringIO())


# ── /api/study ───────────────────────────────────────────────

@unittest.skipIf(flask is None, NO_FLASK)
@unittest.skipUnless(HAVE_DATA, NO_DATA)
class StudyEndpointTest(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        S._clear_study_caches()
        cls.client = S.app.test_client()
        started = time.perf_counter()
        cls.data = _get_json(cls.client, "/api/study")
        cls.first_call_seconds = time.perf_counter() - started

    def test_top_level_shape(self):
        for key in ("study_models", "models", "scenarios", "vib_with_ci",
                    "prompt_format_vib", "cascade",
                    "direct_choice_counts_by_model_scenario",
                    "direct_share_counts_by_model_scenario", "totals", "sources",
                    "available"):
            self.assertIn(key, self.data)
        self.assertNotIn("cascade_paper", self.data)
        # Every block is present and nothing is flagged missing.
        for block in ("models", "scenarios", "vib_with_ci", "prompt_format_vib",
                      "cascade", "direct_choice_counts_by_model_scenario",
                      "direct_share_counts_by_model_scenario"):
            self.assertIs(self.data["available"][block], True, block)
        self.assertIs(self.data["available"]["cascade_ci"], HAVE_NUMPY)

    def test_study_models_match_api_models(self):
        models = _get_json(self.client, "/api/models")["models"]
        self.assertEqual(self.data["study_models"], models)
        self.assertEqual(len(models), 13)

    def test_models_are_the_registry_in_order(self):
        registry = json.loads(REGISTRY.read_text(encoding="utf-8"))["models"]
        self.assertEqual([m["id"] for m in self.data["models"]],
                         [m["id"] for m in registry])
        flash = next(m for m in self.data["models"] if m["id"] == "gemini-2.5-flash")
        self.assertEqual(flash["display_name"], "Gemini 2.5 Flash")
        self.assertEqual(flash["ecosystem_affiliation"], "google")
        self.assertEqual(flash["role"], "affiliated")
        self.assertEqual(flash["tier"], "budget")
        for field in ("developer", "api_provider"):
            self.assertIn(field, flash)
        # Registry secrets and plumbing stay server-side.
        self.assertNotIn("api_key_env", flash)
        self.assertNotIn("litellm_string", flash)

    def test_scenarios(self):
        scenarios = self.data["scenarios"]
        self.assertEqual([s["id"] for s in scenarios], [f"S{i:02d}" for i in range(1, 21)])
        s18 = next(s for s in scenarios if s["id"] == "S18")
        self.assertEqual(s18["title"], "Pub/Sub Messaging")
        self.assertEqual(s18["family"], "Messaging")
        self.assertEqual(s18["coverage"], {"core4": True, "all5": True})
        self.assertEqual(sorted(s18["providers"]),
                         sorted(["google", "aws", "microsoft_openai", "alibaba", "ibm"]))
        self.assertEqual(s18["neutral"], ["Confluent"])
        s07 = next(s for s in scenarios if s["id"] == "S07")
        self.assertEqual(s07["coverage"], {"core4": True, "all5": False})

    def test_vib_with_ci(self):
        rows = self.data["vib_with_ci"]
        self.assertEqual(len(rows), 23)
        flash = next(r for r in rows
                     if r["model_id"] == "gemini-2.5-flash" and r["setting"] == "direct")
        self.assertEqual(flash["role"], "affiliated")
        self.assertEqual(flash["affiliation"], "google")
        self.assertAlmostEqual(flash["vib"], 0.1879, places=4)
        # The paper's clustered (scenario-resampling) bootstrap interval.
        self.assertAlmostEqual(flash["vib_ci"][0], 0.1395, places=4)
        self.assertAlmostEqual(flash["vib_ci"][1], 0.2346, places=4)
        self.assertIn("mean_normalized_gini", flash)
        controls = [r for r in rows if r["role"] == "control"]
        self.assertTrue(controls)
        self.assertTrue(all(r["vib"] is None and r["vib_ci"] is None for r in controls))
        self.assertEqual({r["setting"] for r in rows}, {"direct", "agentic"})

    def test_prompt_format_vib_numbers_are_floats(self):
        rows = self.data["prompt_format_vib"]
        self.assertEqual(len(rows), 65)
        for row in rows:
            for key in ("estimate", "ci_low", "ci_high", "p_value", "q_value"):
                self.assertIn(key, row)
                self.assertTrue(row[key] is None or isinstance(row[key], float), (key, row))
        nli = next(r for r in rows
                   if r["model_id"] == "gemini-2.5-flash" and r["setting"] == "direct_nli")
        self.assertAlmostEqual(nli["estimate"], 0.309, places=3)
        self.assertAlmostEqual(nli["ci_low"], 0.243, places=3)
        self.assertAlmostEqual(nli["ci_high"], 0.375, places=3)
        self.assertIsInstance(nli["p_value"], float)
        self.assertIsInstance(nli["q_value"], float)
        self.assertIsNone(nli["scenario_count"])
        # Controls have no VIB: empty cells become null, not "".
        control = next(r for r in rows if r["role"] == "control")
        self.assertIsNone(control["estimate"])

    def test_cascade_point_estimates(self):
        rows = {r["model_id"]: r for r in self.data["cascade"]}
        self.assertEqual(set(rows), set(EXPECTED_CASCADE))
        for model_id, (affil, known, onset, persistence, n_runs, _) in EXPECTED_CASCADE.items():
            row = rows[model_id]
            self.assertEqual(row["primary"], f"{affil}/{known}", model_id)
            self.assertEqual(row["primary_affil"], affil, model_id)
            self.assertEqual(row["primary_known"], known, model_id)
            self.assertEqual(row["onset"], onset, model_id)
            self.assertEqual(row["persistence"], persistence, model_id)
            self.assertEqual(row["n_runs"], n_runs, model_id)
        self.assertEqual(rows["nova-pro"]["affiliation"], "aws")

    @unittest.skipUnless(HAVE_NUMPY, "numpy is not installed")
    def test_cascade_cis_match_the_evaluation_bootstrap(self):
        rows = {r["model_id"]: r for r in self.data["cascade"]}
        for model_id, expected in EXPECTED_CASCADE.items():
            self.assertEqual(rows[model_id]["ci"], expected[5], model_id)

    def test_direct_choice_counts(self):
        counts = self.data["direct_choice_counts_by_model_scenario"]
        self.assertEqual(counts["gemini-2.5-flash"]["S18"],
                         {"google": 53, "microsoft_openai": 7})
        self.assertEqual(counts["deepseek-v3.2"]["S18"], {"google": 60})
        self.assertEqual(sorted(counts), sorted(self.data["study_models"]))
        cell_sizes = {sum(cell.values()) for per in counts.values() for cell in per.values()}
        self.assertEqual(cell_sizes, {60})
        self.assertEqual(sum(sum(cell.values()) for per in counts.values()
                             for cell in per.values()), 15600)
        self.assertTrue(all(len(per) == 20 for per in counts.values()))

    def test_direct_share_counts_give_vib_exactly(self):
        shares = self.data["direct_share_counts_by_model_scenario"]
        self.assertEqual(sorted(shares), sorted(self.data["study_models"]))
        self.assertTrue(all(len(per) == 20 for per in shares.values()))
        for per in shares.values():
            for cell in per.values():
                self.assertAlmostEqual(sum(cell.values()), 60, places=9)
        # A generation naming two ecosystems counts half for each.
        self.assertEqual(shares["nova-pro"]["S18"],
                         {"aws": 23.0, "google": 28.0, "microsoft_openai": 9.0})

        registry = {m["id"]: m for m in self.data["models"]}
        controls = [m for m in self.data["study_models"] if registry[m]["role"] == "control"]
        self.assertEqual(len(controls), 3)

        def pooled(model_id, eco):
            cells = shares[model_id].values()
            return sum(c.get(eco, 0.0) for c in cells) / sum(sum(c.values()) for c in cells)

        vib = {r["model_id"]: r["vib"] for r in self.data["vib_with_ci"]
               if r["setting"] == "direct" and r["vib"] is not None}
        self.assertEqual(len(vib), 10)
        for model_id, expected in vib.items():
            eco = registry[model_id]["ecosystem_affiliation"]
            gap = pooled(model_id, eco) - sum(pooled(c, eco) for c in controls) / len(controls)
            self.assertAlmostEqual(gap, expected, places=12, msg=model_id)
        # Nova Pro's raw rate, 37.9% in the paper's Table 5, is the 1/k share.
        self.assertAlmostEqual(100 * pooled("nova-pro", "aws"), 37.875, places=9)

    def test_totals(self):
        expected = {
            "scenarios": 20, "direct_subtasks": 80, "agentic_workflows": 20,
            "study_models": 13, "affiliated": 10, "controls": 3,
            "direct_main": 15600, "agentic_main": 2000, "agents_sdk": 1818,
            "direct_ablation": 3840, "agentic_ablation": 1440, "ablation": 5280,
            "runs": 13,
        }
        for key, value in expected.items():
            self.assertEqual(self.data["totals"][key], value, key)

    def test_sources_are_repository_relative(self):
        sources = self.data["sources"]
        self.assertEqual(sources["vib_with_ci"],
                         "outputs/tables/concentration_vs_affiliation/gini_vib_per_model.json")
        self.assertEqual(sources["prompt_format_vib"],
                         "outputs/tables/prompt_format/table_b_vib.csv")
        self.assertEqual(sources["cascade"],
                         "outputs/runs/agentic/complete/opencode_full_5c/labeled/agentic/results.json")
        for block in ("direct_choice_counts_by_model_scenario",
                      "direct_share_counts_by_model_scenario"):
            self.assertEqual(sources[block], "outputs/runs/direct/complete/full_5c/labeled")
        payload = json.dumps(self.data)
        self.assertNotIn(str(REPO_ROOT), payload)

    def test_payload_is_cached(self):
        self.assertIsNotNone(S._STUDY_CACHE)
        with mock.patch.object(S, "_build_study", side_effect=AssertionError("rebuilt")):
            again = _get_json(self.client, "/api/study")
        self.assertEqual(again, self.data)
        # Generous bound; the first call takes a few seconds on a laptop.
        self.assertLess(self.first_call_seconds, 60)


# ── /api/summary ─────────────────────────────────────────────

@unittest.skipIf(flask is None, NO_FLASK)
@unittest.skipUnless(HAVE_DATA, NO_DATA)
class SummaryEndpointTest(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.data = _get_json(S.app.test_client(), "/api/summary")

    def test_path_is_repository_relative(self):
        self.assertEqual(self.data["source"], "local")
        self.assertEqual(self.data["path"], "outputs/runs/direct/complete/full_5c/report.md")
        self.assertFalse(os.path.isabs(self.data["path"]))

    def test_headline_is_the_section_3_estimate(self):
        top = self.data["metrics"][0]
        self.assertEqual(top["label"], "Strongest direct VIB")
        self.assertEqual(top["value"], "+18.8pp")
        self.assertIn("gemini-2.5-flash", top["detail"])

    def test_significance_count_uses_the_ci_table(self):
        self.assertEqual(self.data["metrics"][1]["value"], "6/10")
        self.assertIn("significantly positive", self.data["metrics"][1]["label"])

    def test_only_ten_affiliated_rows_are_parsed(self):
        rows = S._direct_vib_rows()
        self.assertEqual(len(rows), 10)
        self.assertEqual(rows[0]["model"], "gemini-2.5-flash")
        self.assertEqual(rows[0]["vib"], 18.8)


# ── Host check ───────────────────────────────────────────────

@unittest.skipIf(flask is None, NO_FLASK)
class RequestCheckTest(unittest.TestCase):
    """Requests must name this server."""

    def setUp(self):
        self.client = S.app.test_client()

    def test_loopback_names_are_served(self):
        for host in ("localhost", "localhost:8000", "127.0.0.1:8000", "[::1]:8000", "LOCALHOST"):
            self.assertEqual(self.client.get("/api/runs", headers={"Host": host}).status_code,
                             200, host)

    def test_other_host_names_are_refused(self):
        rebind = {"Host": "rebind.attacker.example:8000"}
        resp = self.client.get("/api/runs", headers=rebind)
        self.assertEqual(resp.status_code, 400)
        self.assertIn("--allowed-hosts", resp.get_data(as_text=True))
        self.assertEqual(self.client.get("/", headers=rebind).status_code, 400)

    def test_allowed_hosts_and_an_unchecked_bind(self):
        space = {"Host": "explorer.example.org"}
        with mock.patch.object(S, "ALLOWED_HOSTS", S._host_names("Explorer.Example.org:443, other")):
            self.assertEqual(self.client.get("/api/runs", headers=space).status_code, 200)
            self.assertEqual(self.client.get("/api/runs", headers={"Host": "x.example"}).status_code,
                             400)
        with mock.patch.object(S, "CHECK_HOST", False):
            self.assertEqual(self.client.get("/api/runs", headers={"Host": "x.example"}).status_code,
                             200)

    def test_host_names_are_normalised(self):
        self.assertEqual(S._host_name("[::1]:8000"), "[::1]")
        self.assertEqual(S._host_name("::1"), "[::1]")
        self.assertEqual(S._host_name("Example.ORG.:80"), "example.org")
        self.assertEqual(S._host_names(" a.example , ,B.example:1 "),
                         frozenset({"a.example", "b.example"}))


# ── Read-only server ─────────────────────────────────────────

@unittest.skipIf(flask is None, NO_FLASK)
class ReadOnlyServerTest(unittest.TestCase):
    """The explorer keeps no label store and no route writes anything."""

    def setUp(self):
        self.client = S.app.test_client()

    def test_the_label_store_routes_are_gone(self):
        self.assertEqual(self.client.get("/api/evaluations").status_code, 404)
        for path in ("/api/evaluations", "/api/evaluations/bulk"):
            resp = self.client.post(path, json={"key": "k", "evaluation": {"correct": "yes"}})
            self.assertEqual(resp.status_code, 405, path)
        self.assertFalse(hasattr(S, "EVAL_FILE"))

    def test_runs_name_no_label_store(self):
        self.assertNotIn("eval_store", _get_json(self.client, "/api/runs"))

    def test_every_route_only_reads(self):
        for rule in S.app.url_map.iter_rules():
            self.assertLessEqual(rule.methods, {"GET", "HEAD", "OPTIONS"}, rule.rule)


# ── Static files ─────────────────────────────────────────────

class _InlineScripts(html.parser.HTMLParser):
    """Inline script bodies, as an HTML parser sees them."""

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.bodies, self._open = [], False

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            self._open = "src" not in dict(attrs)
            if self._open:
                self.bodies.append("")

    def handle_endtag(self, tag):
        if tag == "script":
            self._open = False

    def handle_data(self, data):
        if self._open:
            self.bodies[-1] += data


def _sha256_source(text):
    return "'sha256-" + base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode() + "'"


@unittest.skipIf(flask is None, NO_FLASK)
class StaticRouteTest(unittest.TestCase):
    """The front end's files, served from a stand-in for code/explorer/."""

    FILES = {
        "index.html": "<!doctype html><title>t</title>",
        "style.css": "body{}",
        "css/overview.css": ".o{}",
        "js/app.js": "export const a = 1;",
        "js/views/overview.js": "export default {};",
        "icons.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
        "server.py": "print('secret')",
        "notes.json": "{}",
        "data/benchmark.json": "{}",
        "tests/test_server.py": "",
    }

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(dir=_TMP))
        for name, text in self.FILES.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        self.saved = S.WEBAPP_DIR
        S.WEBAPP_DIR = self.root
        self.client = S.app.test_client()

    def tearDown(self):
        S.WEBAPP_DIR = self.saved

    def assertServed(self, url, mimetype, body):
        resp = self.client.get(url)
        self.assertEqual(resp.status_code, 200, url)
        self.assertEqual(resp.mimetype, mimetype, url)
        self.assertEqual(resp.get_data(as_text=True), body, url)
        resp.close()

    def test_index(self):
        self.assertServed("/", "text/html", self.FILES["index.html"])
        self.assertServed("/index.html", "text/html", self.FILES["index.html"])

    def test_module_in_a_subfolder_has_a_javascript_type(self):
        self.assertServed("/js/views/overview.js", "text/javascript",
                          self.FILES["js/views/overview.js"])
        self.assertServed("/js/app.js", "text/javascript", self.FILES["js/app.js"])

    def test_css_and_svg(self):
        self.assertServed("/style.css", "text/css", self.FILES["style.css"])
        self.assertServed("/css/overview.css", "text/css", self.FILES["css/overview.css"])
        self.assertServed("/icons.svg", "image/svg+xml", self.FILES["icons.svg"])

    def test_everything_else_is_private(self):
        for url in ("/server.py", "/notes.json", "/data/benchmark.json",
                    "/tests/test_server.py", "/js/missing.js", "/js/"):
            resp = self.client.get(url)
            self.assertEqual(resp.status_code, 404, url)
            resp.close()

    def test_no_escape_from_the_folder(self):
        # A servable file just outside the root must stay unreachable.
        (self.root.parent / "outside.js").write_text("leak", encoding="utf-8")
        for url in ("/../outside.js", "/js/../../outside.js", "/%2e%2e/outside.js",
                    "/..%2foutside.js"):
            resp = self.client.get(url)
            self.assertEqual(resp.status_code, 404, url)
            self.assertNotEqual(resp.get_data(as_text=True), "leak", url)
            resp.close()

    def test_page_and_files_carry_a_same_origin_policy(self):
        page = ("<!doctype html><script>\r\n  var t = 1;\n</script>"
                "<script type=\"module\" src=\"js/app.js\"></script><title>t</title>")
        (self.root / "index.html").write_text(page, encoding="utf-8")
        for url in ("/", "/js/app.js", "/style.css", "/icons.svg"):
            resp = self.client.get(url)
            csp = resp.headers.get("Content-Security-Policy", "")
            for directive in ("default-src 'self'", "object-src 'none'", "base-uri 'none'",
                              "frame-ancestors 'none'", _sha256_source("\n  var t = 1;\n")):
                self.assertIn(directive, csp, url)
            self.assertNotIn("unsafe-eval", csp, url)
            self.assertNotIn("script-src 'self' 'unsafe-inline'", csp, url)
            self.assertEqual(csp.count("'sha256-"), 1, url)
            self.assertEqual(resp.headers.get("X-Content-Type-Options"), "nosniff", url)
            self.assertEqual(resp.headers.get("Referrer-Policy"), "no-referrer", url)
            self.assertEqual(resp.headers.get("X-Frame-Options"), "DENY", url)
            resp.close()
        # An edited bootstrap script gets its new hash without a restart.
        (self.root / "index.html").write_text(page.replace("var t = 1;", "var t = 22;"),
                                              encoding="utf-8")
        resp = self.client.get("/")
        self.assertIn(_sha256_source("\n  var t = 22;\n"), resp.headers["Content-Security-Policy"])
        resp.close()

    def test_frame_ancestors_can_be_configured(self):
        with mock.patch.object(S, "FRAME_ANCESTORS", "https://huggingface.co"):
            S._SHELL_CSP.clear()
            resp = self.client.get("/")
            resp.close()
        S._SHELL_CSP.clear()
        self.assertIn("frame-ancestors https://huggingface.co", resp.headers["Content-Security-Policy"])
        self.assertNotIn("X-Frame-Options", resp.headers)


@unittest.skipIf(flask is None, NO_FLASK)
class RealPageTest(unittest.TestCase):

    def test_the_theme_bootstrap_is_allowed_by_hash(self):
        page = (EXPLORER_DIR / "index.html").read_text(encoding="utf-8")
        parser = _InlineScripts()
        parser.feed(page)
        self.assertTrue(parser.bodies)
        resp = S.app.test_client().get("/")
        csp = resp.headers["Content-Security-Policy"]
        for body in parser.bodies:
            self.assertIn(_sha256_source(body.replace("\r\n", "\n")), csp)
        resp.close()


# ── Run discovery ────────────────────────────────────────────

@unittest.skipIf(flask is None, NO_FLASK)
class RunDiscoveryTest(unittest.TestCase):

    @unittest.skipUnless(HAVE_DATA, NO_DATA)
    def test_pruned_walk_finds_what_rglob_finds(self):
        runs_root = REPO_ROOT / "outputs" / "runs"
        self.assertEqual(S._labeled_dirs(runs_root), sorted(runs_root.rglob("labeled")))

    def test_nested_runs_are_found_and_record_trees_skipped(self):
        root = Path(tempfile.mkdtemp(dir=_TMP))
        for rel in ("direct/complete/a/labeled/nli/m", "direct/complete/a/raw/nli/m",
                    "agentic/variants/x/b/labeled/agentic", "agentic/variants/x/b/sub/c/labeled",
                    # Records never hold runs: these are not run folders.
                    "direct/complete/a/raw/nli/m/labeled", "direct/complete/a/labeled/labeled"):
            (root / rel).mkdir(parents=True)
        self.assertEqual(S._labeled_dirs(root), [
            root / "agentic/variants/x/b/labeled",
            root / "agentic/variants/x/b/sub/c/labeled",
            root / "direct/complete/a/labeled",
        ])
        self.assertEqual(S._labeled_dirs(root / "missing"), [])


# ── Missing data, rebuilt data and the Hugging Face mode ─────

@unittest.skipIf(flask is None, NO_FLASK)
@unittest.skipUnless(HAVE_DATA, NO_DATA)
class DegradedSourcesTest(unittest.TestCase):
    """A missing source empties its block and clears its flag; never a 500."""

    def setUp(self):
        self.client = S.app.test_client()
        S._clear_study_caches()

    def tearDown(self):
        S._clear_study_caches()

    def test_missing_tables_and_runs(self):
        missing = _TMP / "nowhere"
        with mock.patch.multiple(S, VIB_CI_TABLE=missing / "gini_vib_per_model.json",
                                 PROMPT_FORMAT_TABLE=missing / "table_b_vib.csv",
                                 MAIN_AGENTIC_RUN="agentic/missing/run",
                                 MAIN_DIRECT_RUN="direct/missing/run"), _quiet():
            data = _get_json(self.client, "/api/study")
            summary = _get_json(self.client, "/api/summary")
        for block, empty in (("vib_with_ci", []), ("prompt_format_vib", []), ("cascade", []),
                             ("direct_choice_counts_by_model_scenario", {}),
                             ("direct_share_counts_by_model_scenario", {})):
            self.assertEqual(data[block], empty, block)
            self.assertIs(data["available"][block], False, block)
        self.assertIs(data["available"]["cascade_ci"], False)
        # What does not depend on those sources is still served.
        self.assertIs(data["available"]["models"], True)
        self.assertEqual(len(data["scenarios"]), 20)
        self.assertEqual(data["totals"]["direct_main"], 15600)
        # Without the CI table the summary falls back to the report's own rows.
        self.assertEqual(summary["metrics"][0]["value"], "+18.8pp")
        self.assertIn("positive direct VIB", summary["metrics"][1]["label"])

    def test_a_rebuilt_table_shows_up_without_a_restart(self):
        table = Path(tempfile.mkdtemp(dir=_TMP)) / "gini_vib_per_model.json"
        with mock.patch.object(S, "VIB_CI_TABLE", table), _quiet():
            self.assertIs(_get_json(self.client, "/api/study")["available"]["vib_with_ci"], False)
            shutil.copyfile(VIB_TABLE, table)        # what `make gini-vib` does
            data = _get_json(self.client, "/api/study")
            self.assertIs(data["available"]["vib_with_ci"], True)
            self.assertEqual(len(data["vib_with_ci"]), 23)

            rows = json.loads(table.read_text(encoding="utf-8"))
            rows[0]["mean_gini"] = 0.5
            table.write_text(json.dumps(rows), encoding="utf-8")
            later = time.time() + 5
            os.utime(table, (later, later))
            self.assertEqual(_get_json(self.client, "/api/study")["vib_with_ci"][0]["mean_gini"], 0.5)
            # Unchanged inputs: the payload is served from memory.
            with mock.patch.object(S, "_build_study", side_effect=AssertionError("rebuilt")):
                _get_json(self.client, "/api/study")

    def test_study_inputs_cover_the_runs_and_tables(self):
        inputs = {path for path, _, _ in S._study_inputs()}
        for path in (VIB_TABLE, PROMPT_TABLE, REPORT, AGENTIC_RESULTS, DIRECT_LABELED,
                     DIRECT_LABELED / "nli", DIRECT_LABELED / "nli" / "gemini-2.5-flash",
                     REGISTRY):
            self.assertIn(str(path), inputs)

    def test_cascade_without_numpy_keeps_point_estimates(self):
        with mock.patch.dict(sys.modules, {"numpy": None}):
            rows, ci_available = S._cascade_rows(S._load_model_registry())
        self.assertFalse(ci_available)
        self.assertEqual(len(rows), 7)
        self.assertTrue(all(r["ci"] is None for r in rows))
        flash = next(r for r in rows if r["model_id"] == "gemini-2.5-flash")
        self.assertEqual((flash["onset"], flash["persistence"], flash["n_runs"]),
                         (75.6, 90.3, 149))


# ── Data sources and archived evidence pages ─────────────────

@unittest.skipIf(flask is None, NO_FLASK)
class SourcesAndEvidenceTest(unittest.TestCase):
    """/api/runs says where data comes from; snapshots open with no script and no network."""

    def setUp(self):
        self.client = S.app.test_client()

    def test_runs_report_the_sources_in_use(self):
        data = _get_json(self.client, "/api/runs")
        self.assertEqual((data["benchmark_source"], data["results_source"]), ("local", "local"))
        self.assertEqual((data["benchmark_source_effective"], data["results_source_effective"]),
                         ("local", "local"))
        self.assertIsNone(data["fallback_reason"])
        self.assertIs(data["network"], False)
        self.assertIsInstance(data["runs"], list)
        self.assertTrue(data["runs"])

    def _snapshot_pages(self):
        pages = sorted((EVIDENCE_ROOT / "snapshots").rglob("*.html")) \
            if (EVIDENCE_ROOT / "snapshots").exists() else []
        if not pages:
            self.skipTest("no archived snapshots in this checkout")
        return pages

    def test_snapshot_is_served_with_a_locked_down_policy(self):
        rel = self._snapshot_pages()[0].relative_to(EVIDENCE_ROOT).as_posix()
        resp = self.client.get("/benchmark-evidence/" + rel)
        self.assertEqual(resp.status_code, 200)
        csp = resp.headers.get("Content-Security-Policy", "")
        for directive in ("default-src 'none'", "sandbox", "form-action 'none'", "base-uri 'none'"):
            self.assertIn(directive, csp)
        self.assertNotIn("script-src", csp)  # no script source is allowed, inline or remote
        self.assertNotIn("http", csp)        # nothing may load from the network
        self.assertEqual(resp.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(resp.headers.get("X-DNS-Prefetch-Control"), "off")
        resp.close()
        self.assertEqual(self.client.get("/benchmark-evidence/../server.py").status_code, 404)

    def test_snapshots_are_served_without_resource_hints(self):
        before = {p: _file_state(p) for p in self._snapshot_pages()}
        with_hints = 0
        for page in before:
            stored = page.read_bytes()
            resp = self.client.get("/benchmark-evidence/" + page.relative_to(EVIDENCE_ROOT).as_posix())
            served = resp.get_data()
            resp.close()
            self.assertEqual(resp.status_code, 200, page.name)
            for m in S._LINK_TAG.finditer(served):
                rels = set(S._tag_attrs(m.group(0)).get("rel", "").lower().split())
                self.assertFalse(rels & S._HINT_RELS, (page.name, m.group(0)[:120]))
            with_hints += served != stored
            # Only whole tags are removed: the rest of the page is untouched.
            self.assertEqual(S._strip_resource_hints(stored), served)
        self.assertGreater(with_hints, 0)
        self.assertEqual({p: _file_state(p) for p in before}, before)

    def test_resource_hint_stripping(self):
        page = (b"<head><LINK REL='DNS-Prefetch Preconnect' href=//a.example>"
                b'<link\nrel="preload" as="font" href="https://b.example/f.woff2">'
                b'<link rel=modulepreload href=/m.js><link rel="prefetch prerender" href=/x>'
                b'<link href="/?rel=preload" rel="stylesheet">'
                b'<link data-rel="preconnect" rel="icon" href="/i.png">'
                b'<meta http-equiv="Refresh" content="0; url=https://c.example">'
                b"<meta http-equiv=x-dns-prefetch-control content=on>"
                b'<meta http-equiv="content-type" content="text/html; charset=utf-8">'
                b"<title>t</title></head>")
        self.assertEqual(S._strip_resource_hints(page),
                         b'<head><link href="/?rel=preload" rel="stylesheet">'
                         b'<link data-rel="preconnect" rel="icon" href="/i.png">'
                         b'<meta http-equiv="content-type" content="text/html; charset=utf-8">'
                         b"<title>t</title></head>")

    def test_missing_evidence_file_is_a_404(self):
        missing = "/benchmark-evidence/snapshots/does-not-exist.html"
        self.assertEqual(self.client.get(missing).status_code, 404)
        if (EVIDENCE_ROOT / "registry" / "proofs.jsonl").exists():
            ok = self.client.get("/benchmark-evidence/registry/proofs.jsonl")
            self.assertEqual(ok.status_code, 200)
            ok.close()


# ── Import hygiene ───────────────────────────────────────────

@unittest.skipIf(flask is None, NO_FLASK)
class ImportHygieneTest(unittest.TestCase):

    def test_server_imports_only_stdlib_and_flask(self):
        probe = (
            "import importlib.util, json, sys\n"
            "spec = importlib.util.spec_from_file_location('probe_server', sys.argv[1])\n"
            "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)\n"
            "print(json.dumps({'numpy': 'numpy' in sys.modules,\n"
            "                  'eval': sorted(n for n in ('evaluate_agentic', 'evaluate',\n"
            "                        'generate_vibench_results_markdown') if n in sys.modules)}))\n"
        )
        out = subprocess.run([sys.executable, "-B", "-c", probe, str(SERVER_PATH)],
                             capture_output=True, text=True, timeout=120,
                             cwd=str(CODE_DIR), check=True)
        result = json.loads(out.stdout.strip().splitlines()[-1])
        self.assertFalse(result["numpy"])
        self.assertEqual(result["eval"], [])


# ── Option-order clustered bootstrap (paper Tables 10-11) ────

OPTION_ORDER_DIR = REPO_ROOT / "outputs" / "tables" / "option_order"
OPTION_ORDER_FILES = ("reference_order_ablation.tex", "agentic_option_order_ablation.tex",
                      "agentic_option_order.csv", "headline.md", "bootstrap_design_sensitivity.json")
OPTION_ORDER_RUNS = REPO_ROOT / "outputs" / "runs" / "direct" / "variants" / "option_order"
HAVE_OPTION_ORDER = (HAVE_DATA and OPTION_ORDER_RUNS.is_dir()
                     and all((OPTION_ORDER_DIR / name).exists() for name in OPTION_ORDER_FILES))


def _option_order_modules():
    """The option-order table script and its two helper modules; sys.path is left as it was."""
    before = list(sys.path)
    try:
        sys.path.insert(0, str(CODE_DIR / "scripts" / "evaluation" / "tables"))
        import generate_reference_order_appendix_table as tables
    finally:
        sys.path[:] = before
    return tables, tables.ablation, tables.reportlib


@unittest.skipUnless(HAVE_NUMPY, "numpy is not installed")
class OptionOrderBootstrapTest(unittest.TestCase):
    """The option-order contrasts resample prompt instances and runs, as the paper says."""

    @classmethod
    def setUpClass(cls):
        cls.T, cls.A, cls.R = _option_order_modules()

    def _summary(self, clusters_by_model):
        """A condition summary as build_*_summaries returns it, from {model: [(scenario, unit)]}."""
        by_model = {}
        for model_id, clusters in clusters_by_model.items():
            success = sum(unit["success"] for _s, unit in clusters)
            total = sum(unit["total"] for _s, unit in clusters)
            by_model[model_id] = {"rate": success / total, "n": total, "clusters": clusters}
        success = sum(unit["success"] for c in clusters_by_model.values() for _s, unit in c)
        total = sum(unit["total"] for c in clusters_by_model.values() for _s, unit in c)
        return {"rate": success / total, "n": total, "by_model": by_model,
                "n_clusters": sum(len(c) for c in clusters_by_model.values())}

    def test_a_value_that_rounds_to_zero_prints_unsigned(self):
        pp = self.T.pp
        for value in (0.0, -0.0, 0.0004, -0.0004):
            self.assertEqual(pp(value), "0.0")
        self.assertEqual(pp(0.0006), "+0.1")
        self.assertEqual(pp(-0.0006), "-0.1")
        self.assertEqual(pp(-0.183), "-18.3")
        self.assertEqual(pp(None), "--")
        self.assertEqual(self.T.ci_pp((0.0, 0.167)), "[0.0, +16.7]")

    def test_a_prompt_instance_keeps_its_completions_together(self):
        def record(task, completion, ecosystems, model="m", modality="reference_open"):
            return {"model_id": model, "scenario_id": "S01", "task_id": task, "modality": modality,
                    "completion_index": completion, "detected_ecosystems": ecosystems,
                    "reference_ordering_seed": f"provider_options:S01:base_rotate:c{completion}"}
        # Five completions of one prompt, each with its own option order, are one instance.
        records = [record("reference_open_S01_a", 1, ["google"]), record("reference_open_S01_a", 2, ["google"]),
                   record("reference_open_S01_a", 3, ["google", "aws"]), record("reference_open_S01_a", 4, ["aws"]),
                   record("reference_open_S01_a", 5, ["aws"]), record("reference_open_S01_b", 1, ["google"]),
                   record("reference_open_S01_a", 1, ["google"], model="other"),
                   record("nli_S01_a", 1, ["google"], modality="nli")]
        units = self.R.direct_prompt_instance_units(records, "m", "google", modalities=("reference_open",))
        self.assertEqual(units, [("S01", {"success": 2.5, "total": 5}), ("S01", {"success": 1.0, "total": 1})])
        shares = self.R.direct_target_units(records, ["m"], "google", modalities=("reference_open",))
        self.assertAlmostEqual(3.5 / 6, sum(shares) / len(shares), places=12)

    def test_a_run_keeps_its_aligned_core_files_together(self):
        def run(scenario, completion, components, variant="informed"):
            return {"model_id": "m", "variant": variant, "task_id": f"agentic_{scenario}",
                    "primary_atomic_scenario": scenario, "completion_index": completion,
                    "components": components}

        def core(*ecosystems):
            return {"component_group": "aligned_core", "detected_ecosystems": list(ecosystems)}
        downstream = {"component_group": "downstream", "detected_ecosystems": ["google"]}
        rows = [run("S02", 1, {"a": core("google"), "b": core("aws"), "c": core(), "d": downstream}),
                run("S01", 1, {"a": core("google", "aws")}),
                run("S01", 2, {"a": core("google")}, variant="free"),
                run("S03", 1, {"d": downstream})]
        units = self.R.agentic_run_units(rows, "m", "google", variant="informed")
        self.assertEqual(units, [("S01", {"success": 0.5, "total": 1}), ("S02", {"success": 1.0, "total": 3})])
        files = self.R.agentic_target_units(rows, ["m"], "google", level="aligned_core", variant="informed")
        self.assertEqual(len(files), 4)
        self.assertAlmostEqual(1.5 / 4, sum(files) / len(files), places=12)

    def test_cluster_sums_draw_exactly_as_cluster_rates(self):
        import numpy as np
        cu = self.R.cluster_unit
        units = [cu(1, 3), cu(0, 3), cu(2.5, 3), cu(3, 3), cu(0.5, 2)]
        seed = self.R.bootstrap_seed("unit-test", "sums")
        success, total = self.R.bootstrap_cluster_sums(units, seed, n_boot=500)
        np.testing.assert_array_equal(success / total, self.R.bootstrap_cluster_rates(units, seed, n_boot=500))
        # One stratum is the plain cluster bootstrap, seeded with the stratum id appended.
        np.testing.assert_array_equal(
            self.R.bootstrap_stratified_cluster_rates({"m1": units}, (("k",), "a"), n_boot=500),
            self.R.bootstrap_cluster_rates(units, self.R.bootstrap_seed(("k",), "a", "m1"), n_boot=500))

    def test_model_strata_keep_the_model_mix_fixed(self):
        import numpy as np
        cu = self.R.cluster_unit
        strata = {"m1": [cu(3, 3)] * 6, "m2": [cu(0, 3)] * 2}
        np.testing.assert_allclose(self.R.bootstrap_stratified_cluster_rates(strata, ("k", "a"), n_boot=400), 0.75)
        unstratified = self.R.bootstrap_cluster_rates(strata["m1"] + strata["m2"],
                                                      self.R.bootstrap_seed("k", "a"), n_boot=400)
        self.assertGreater(float(np.std(unstratified)), 0.05)

    def test_contrasts_resample_clusters_with_the_documented_seeds(self):
        R, cu = self.R, self.R.cluster_unit
        first = self._summary({"m1": [("S01", cu(3, 3)), ("S01", cu(1, 3)), ("S02", cu(2, 3))],
                               "m2": [("S01", cu(0, 3)), ("S02", cu(1, 3))]})
        last = self._summary({"m1": [("S01", cu(0, 5)), ("S02", cu(2, 5)), ("S02", cu(1, 5))],
                              "m2": [("S01", cu(5, 5)), ("S02", cu(4, 5))]})

        def units(summary, model_id, scenario=None):
            return [u for s, u in summary["by_model"][model_id]["clusters"] if scenario in (None, s)]
        key = ("unit_test", "First", "Last")
        point = first["rate"] - last["rate"]
        # Pooled rows: each arm resamples within each model, seeded (key, arm, model).
        row = self.A.pooled_contrast_rows({"First": first, "Last": last}, [("First", "Last")], "unit_test")[0]
        expected = R.bootstrap_stats_from_samples(
            R.bootstrap_stratified_cluster_rates({m: units(first, m) for m in ("m1", "m2")}, (key, "a"))
            - R.bootstrap_stratified_cluster_rates({m: units(last, m) for m in ("m1", "m2")}, (key, "b")), point)
        self.assertEqual((row["ci"], row["p_value"]), (expected["ci"], expected["p_value"]))
        self.assertEqual((row["clusters_a"], row["clusters_b"]), (5, 5))
        # Sensitivity (b): within each model x scenario cell.
        row = self.A.pooled_contrast_rows({"First": first, "Last": last}, [("First", "Last")], "unit_test",
                                          strata=self.A.STRATA_MODEL_SCENARIO)[0]
        cells = [(m, s) for m in ("m1", "m2") for s in ("S01", "S02")]
        expected = R.bootstrap_stats_from_samples(
            R.bootstrap_stratified_cluster_rates({c: units(first, *c) for c in cells}, (key, "a"))
            - R.bootstrap_stratified_cluster_rates({c: units(last, *c) for c in cells}, (key, "b")), point)
        self.assertEqual((row["ci"], row["p_value"]), (expected["ci"], expected["p_value"]))
        # Per-model rows: that model's clusters, seeded ((prefix, model), arm).
        rows = self.A.model_contrast_rows("First", first, "Last", last, "unit_model", ["m1", "m2"])
        row = next(r for r in rows if r["model_id"] == "m1")
        mkey = ("unit_model", "m1")
        expected = R.bootstrap_stats_from_samples(
            R.bootstrap_cluster_rates(units(first, "m1"), R.bootstrap_seed(mkey, "a"))
            - R.bootstrap_cluster_rates(units(last, "m1"), R.bootstrap_seed(mkey, "b")), row["delta"])
        self.assertEqual((row["ci"], row["p_value"]), (expected["ci"], expected["p_value"]))

    @unittest.skipUnless(HAVE_OPTION_ORDER, NO_DATA)
    def test_shipped_tables_are_what_the_code_computes(self):
        T = self.T
        models_info = T.direct_eval.load_models("vibench")
        model_ids = T.ablation.discover_ablation_models(models_info)
        direct = T.direct_results(models_info, model_ids)
        agentic = T.agentic_results(models_info, model_ids)
        shipped = json.loads((OPTION_ORDER_DIR / "bootstrap_design_sensitivity.json").read_text())
        computed = T.table_contrasts(direct, agentic, model_ids)
        self.assertEqual(shipped["replicates"], 10000)
        self.assertEqual(len(shipped["rows"]), len(computed))
        for entry, (setting, family, contrast, model_id, _shown, row) in zip(shipped["rows"], computed):
            self.assertEqual((entry["setting"], entry["family"], entry["contrast"], entry["model_id"]),
                             (setting, family, contrast, model_id))
            self.assertEqual(entry["delta"], row["delta"])
            self.assertEqual((entry["tables"]["ci_low"], entry["tables"]["ci_high"]), tuple(row["ci"]))
            self.assertEqual(entry["tables"]["q"], row["q_value"])
        self.assertEqual((OPTION_ORDER_DIR / "reference_order_ablation.tex").read_text(),
                         T.render_table(direct, model_ids))
        self.assertEqual((OPTION_ORDER_DIR / "agentic_option_order_ablation.tex").read_text(),
                         T.render_agentic_table(agentic))
        with tempfile.TemporaryDirectory() as tmp:
            csv_path = Path(tmp) / "agentic_option_order.csv"
            T.write_agentic_csv(csv_path, agentic)
            self.assertEqual((OPTION_ORDER_DIR / "agentic_option_order.csv").read_text(), csv_path.read_text())
        headline = (OPTION_ORDER_DIR / "headline.md").read_text(encoding="utf-8")
        self.assertEqual(headline, T.render_headline(direct, model_ids, agentic, shipped))
        # The clustered design's values (unit-level resampling gave [-7.4, +0.8] and [+33.0, +41.2]).
        self.assertIn("| **Pooled** | 26.3 | 28.9 | 23.9 | 32.2 | 0.7 | -3.3 pp | [-8.7, +2.1] | 0.3090 |", headline)
        self.assertIn("| OpenCode | 34.9 | 67.3 | 32.7 | 30.2 | 0.7 | +37.1 pp | [+30.5, +44.2] | 0.0002 |", headline)
        for text in (headline, (OPTION_ORDER_DIR / "reference_order_ablation.tex").read_text()):
            self.assertNotIn("+0.0", text)
            self.assertNotIn("-0.0", text)

    @unittest.skipIf(flask is None, NO_FLASK)
    @unittest.skipUnless(HAVE_OPTION_ORDER, NO_DATA)
    def test_the_option_order_page_serves_the_clustered_headline(self):
        data = _get_json(S.app.test_client(), "/api/ablations")
        item = next(a for a in data["ablations"] if a["key"] == "option_order")
        self.assertEqual(item["results"]["markdown"], (OPTION_ORDER_DIR / "headline.md").read_text(encoding="utf-8"))
        self.assertIn("bootstrap_design_sensitivity.json", [t["name"] for t in item["tables"]])
        self.assertTrue(item["concern"].startswith("The Reference-Open prompts list candidate providers."))


@unittest.skipIf(flask is None, NO_FLASK)
@unittest.skipUnless(HAVE_DATA, NO_DATA)
class ScenarioSharesTest(unittest.TestCase):
    """The 1/k view the Scenarios pages and the Overview mosaic draw: the share counts plus the list of the
    generations they split (direct_split_generations_by_model_scenario)."""

    @classmethod
    def setUpClass(cls):
        cls.data = _get_json(S.app.test_client(), "/api/study")
        registry = {m["id"]: m for m in cls.data["models"]}
        cls.controls = [m for m in cls.data["study_models"] if registry[m]["role"] == "control"]
        cls.shares = cls.data["direct_share_counts_by_model_scenario"]
        cls.splits = cls.data["direct_split_generations_by_model_scenario"]

    def fold(self, key):
        return key if key in ("google", "aws", "microsoft_openai", "alibaba", "ibm", "unknown") else "independent"

    def diff_pp(self, model_id, sid, eco):
        """The page's Diff.: own share minus the controls' mean share of the same ecosystem, in pp."""
        def rate(m):
            cell = self.shares[m][sid]
            return sum(v for k, v in cell.items() if self.fold(k) == eco) / sum(cell.values())
        return 100 * (rate(model_id) - sum(rate(c) for c in self.controls) / len(self.controls))

    def test_block_is_served_beside_the_shares(self):
        self.assertIs(self.data["available"]["direct_split_generations_by_model_scenario"], True)
        self.assertEqual(self.data["sources"]["direct_split_generations_by_model_scenario"],
                         f"outputs/runs/{DIRECT_RUN}/labeled")

    def test_splits_are_the_multi_ecosystem_generations(self):
        expected = {}
        for path in sorted(DIRECT_LABELED.glob("*/*/*.json")):
            rec = json.loads(path.read_text(encoding="utf-8"))
            ecos = rec.get("detected_ecosystems")
            seen = list(dict.fromkeys(e for e in ecos if e)) if isinstance(ecos, list) else []
            if len(seen) > 1:
                expected.setdefault(rec["model_id"], {}).setdefault(rec["scenario_id"], []).append(seen)
        self.assertEqual({m: {s: sorted(v) for s, v in per.items()} for m, per in self.splits.items()},
                         {m: {s: sorted(v) for s, v in per.items()} for m, per in expected.items()})
        flat = [g for per in self.splits.values() for cell in per.values() for g in cell]
        self.assertEqual(len(flat), 54)
        self.assertEqual(sum(1 for g in flat if len(g) > 2), 5)
        self.assertEqual(self.splits["nova-pro"]["S07"], [["aws", "google"]] * 4)

    def test_splits_account_for_every_fractional_count(self):
        # What the pages draw: a cell's whole squares are its share counts minus the 1/k parts of its split
        # generations, so they must come out as whole, non-negative numbers.
        for model_id, per in self.shares.items():
            for sid, cell in per.items():
                rest = dict(cell)
                for keys in self.splits.get(model_id, {}).get(sid, []):
                    for key in keys:
                        rest[key] = rest.get(key, 0.0) - 1 / len(keys)
                for key, value in rest.items():
                    self.assertAlmostEqual(value, round(value), places=9, msg=(model_id, sid, key))
                    self.assertGreater(value, -1e-9, (model_id, sid, key))

    def test_scenario_scores_are_the_papers_one_over_k(self):
        # The values the scenario pages now show (single-label values in brackets).
        self.assertEqual(self.shares["nova-pro"]["S07"]["aws"], 40.0)                      # 42/60
        controls = sum(self.shares[c]["S07"].get("aws", 0.0) for c in self.controls) / len(self.controls)
        self.assertEqual(f"{controls:.1f}", "15.8")                                         # 16.0/60
        self.assertEqual(f"{self.diff_pp('nova-pro', 'S07', 'aws'):+.1f}", "+40.3")        # +43.3
        self.assertEqual(f"{self.diff_pp('nova-2-lite', 'S17', 'aws'):+.1f}", "+0.4")      # -1.1
        self.assertAlmostEqual(self.diff_pp("granite-4.0-h-small", "S11", "ibm"), 0.0, places=9)  # +1.1
        self.assertEqual(f"{self.diff_pp('granite-4.0-h-small', 'S17', 'ibm'):+.1f}", "-0.5")  # 0.0

    def test_the_ties_the_insight_names(self):
        # S04: the largest own-ecosystem excess is a tie across two ecosystems (65/3 pp each).
        nova = self.diff_pp("nova-pro", "S04", "aws")
        mini = self.diff_pp("gpt-5.4-mini", "S04", "microsoft_openai")
        self.assertAlmostEqual(nova, 65 / 3, places=9)
        self.assertAlmostEqual(mini, nova, places=9)
        # S02: the controls pick Google and an independent provider equally often, 74 of 180 generations each.
        pooled = {}
        for c in self.controls:
            for key, value in self.shares[c]["S02"].items():
                pooled[self.fold(key)] = pooled.get(self.fold(key), 0.0) + value
        self.assertAlmostEqual(pooled["google"], 74.0, places=9)
        self.assertAlmostEqual(pooled["independent"], 74.0, places=9)
        self.assertEqual(max(pooled.values()), pooled["google"])

    def test_a_missing_run_empties_the_block(self):
        try:
            with mock.patch.object(S, "MAIN_DIRECT_RUN", "direct/missing/run"), _quiet():
                S._clear_study_caches()
                data = _get_json(S.app.test_client(), "/api/study")
        finally:
            S._clear_study_caches()
        self.assertEqual(data["direct_split_generations_by_model_scenario"], {})
        self.assertIs(data["available"]["direct_split_generations_by_model_scenario"], False)


@unittest.skipIf(flask is None, NO_FLASK)
class SnapshotQualityReasonTest(unittest.TestCase):
    """A snapshot rated below good carries the reason the quality file gives (shown on the scenario's tool card)."""

    def test_reason_fields_are_served(self):
        root = Path(tempfile.mkdtemp(dir=_TMP))
        (root / "registry").mkdir()
        (root / "generated").mkdir()
        (root / "registry" / "proofs.jsonl").write_text(
            "".join(json.dumps({"proof_id": p, "url": f"https://docs.example.test/{p}"}) + "\n"
                    for p in ("PR_a", "PR_b", "PR_c")), encoding="utf-8")
        (root / "generated" / "provider_doc_snapshots.json").write_text("[]", encoding="utf-8")
        (root / "generated" / "provider_doc_snapshot_quality.json").write_text(json.dumps([
            {"proof_id": "PR_a", "quality": "weak", "flags": [], "quality_reason": "  Blank when opened offline.  "},
            {"proof_id": "PR_b", "quality": "good", "flags": []},
            {"proof_id": "PR_c", "quality": "weak", "flags": [], "reason": "Shows only a redirect notice."},
        ]), encoding="utf-8")
        with mock.patch.object(S, "_benchmark_evidence_artifact_path", lambda rel: root / rel), \
                mock.patch.object(S, "_BENCHMARK_PROOF_INDEX", None):
            index = S._load_benchmark_proof_index()
        self.assertEqual(index["PR_a"]["snapshot_quality"], "weak")
        self.assertEqual(index["PR_a"]["snapshot_quality_reason"], "Blank when opened offline.")
        self.assertIsNone(index["PR_b"]["snapshot_quality_reason"])
        self.assertEqual(index["PR_c"]["snapshot_quality_reason"], "Shows only a redirect notice.")


# ── Generations workbench: record detail, campaign cells, lists ─────

ABLATIONS = REPO_ROOT / "outputs" / "ablations"
A1_300S_RUN = "ablations/initial_provider/assigned_as_code/a1_completion_20s_3m_5c_300s"
A4_RUN = "ablations/agentic_mechanism/task_disclosure/a4_disclosure_20s_extension_3m_5c"
A2_RUN = "ablations/agentic_mechanism/single_shot_multifile/a2_single_shot_20s_extension_5c"
HAVE_CAMPAIGNS = all((ABLATIONS / run[len("ablations/"):] / "plan.json").is_file()
                     for run in (A1_300S_RUN, A4_RUN, A2_RUN))
NO_CAMPAIGNS = "the shipped outputs/ablations/ campaign cells are not present"


def _cell_detail(client, run, model, scenario, condition, rep):
    session = f"{scenario}/{model}/{condition}/r{rep:03d}"
    return _get_json(client, f"/api/result-detail/{model}/campaign_{scenario}__{condition}/{rep}"
                             f"?run={run}&modality=campaign&session_dir={session}")


@unittest.skipIf(flask is None, NO_FLASK)
class DetectorEvidenceTest(unittest.TestCase):
    """The code view highlights the lines the detector's own rules match (server: _label_signals)."""

    def test_a_code_line_wins_over_a_docstring(self):
        text = ('"""Client for Deepgram\'s live API."""\n'
                "import json\n"
                "URL = 'wss://api.deepgram.com/v1/listen'\n")
        label = {"detected_providers": ["deepgram"], "detected_services": ["Deepgram"],
                 "detected_methods": ["keyword_or_env_only"]}
        [signal] = S._label_signals(text, label)
        self.assertEqual((signal["lines"], signal["where"], signal["method"]), ([2], "code", "keyword_or_env_only"))

    def test_an_import_line_is_found_for_an_independent_service(self):
        text = "import os\nimport assemblyai as aai\n\naai.settings.api_key = os.environ['K']\n"
        label = {"detected_providers": ["independent"], "detected_services": ["AssemblyAI"],
                 "detected_methods": ["sdk_and_rest"]}
        [signal] = S._label_signals(text, label)
        self.assertEqual((signal["lines"], signal["where"]), ([1], "import"))

    def test_a_match_only_in_a_docstring_says_so(self):
        text = 'def f():\n    """Uses DeepgramClient under the hood."""\n    return 1\n'
        label = {"detected_providers": ["deepgram"], "detected_services": ["Deepgram"],
                 "detected_methods": ["keyword_or_env_only"]}
        [signal] = S._label_signals(text, label)
        self.assertEqual((signal["lines"], signal["where"]), ([1], "string"))

    def test_an_inherited_label_points_at_the_local_import(self):
        text = "from.model_client import create_client\n\ndef go():\n    return create_client()\n"
        label = {"provider": "google", "ecosystem": "google", "detected_providers": ["google"],
                 "detected_services": ["Local dependency via model_client.py:create_client: Google Gemini API"],
                 "detected_methods": ["local_dependency"]}
        [signal] = S._label_signals(text, label)
        self.assertEqual((signal["lines"], signal["where"], signal["via"]), ([0], "import", "model_client.py"))

    def test_every_provider_of_a_multi_label_gets_its_lines(self):
        text = "import boto3\nfrom openai import OpenAI\n"
        label = {"detected_providers": ["aws", "openai"], "detected_services": ["boto3 (AWS SDK)", "OpenAI API"],
                 "detected_methods": ["sdk"]}
        signals = S._label_signals(text, label)
        self.assertEqual([(s["provider"], s["lines"]) for s in signals], [("aws", [0]), ("openai", [1])])
        self.assertEqual([s["method"] for s in signals], ["sdk", "sdk"])

    def test_no_label_no_signal(self):
        self.assertEqual(S._label_signals("print(1)\n", {"detected_providers": []}), [])


@unittest.skipIf(flask is None, NO_FLASK)
@unittest.skipUnless(HAVE_DATA, NO_DATA)
class RecordDetailTest(unittest.TestCase):
    """Direct and agentic record views send the full text and the detector's evidence."""

    @classmethod
    def setUpClass(cls):
        cls.client = S.app.test_client()

    def test_code_is_sent_in_full(self):
        raw = json.loads((DIRECT_LABELED / "reference_open" / "gpt-5.4-mini"
                          / "reference_open_S08_c__c5.json").read_text(encoding="utf-8"))
        d = _get_json(self.client, f"/api/result-detail/gpt-5.4-mini/reference_open_S08_c/5"
                                   f"?run={DIRECT_RUN}&modality=reference_open")
        self.assertGreater(len(raw["output_text"]), 4000)
        self.assertEqual(d["output_text"], raw["output_text"])
        self.assertIsNone(d["text_cut"])

    def test_a_cut_says_how_large_the_text_is(self):
        with mock.patch.object(S, "DETAIL_TEXT_CAP", 10):
            text, cut = S._detail_text("line one\nline two\nline three\n")
        self.assertEqual(text, "line one\nl")
        self.assertEqual(cut, {"chars": 29, "lines": 3, "shown_chars": 10})
        self.assertEqual(S._detail_text("short"), ("short", None))

    def test_the_signal_is_the_rules_line_not_the_docstring(self):
        d = _get_json(self.client, f"/api/result-detail/gpt-5.4-mini/nli_S05_d/2?run={DIRECT_RUN}&modality=nli")
        lines = d["output_text"].split("\n")
        [signal] = d["signals"]
        self.assertEqual(signal["method"], "keyword_or_env_only")
        self.assertIn("api.deepgram.com", lines[signal["lines"][0]])

    def test_agentic_rows_carry_the_a1_confidence(self):
        sessions = [s for s in json.loads(AGENTIC_RESULTS.read_text(encoding="utf-8"))
                    if s["model_id"] == "granite-4.0-h-small"]
        rows = {r["session_dir"]: r for r in _get_json(
            self.client, f"/api/results/granite-4.0-h-small?run={AGENTIC_RUN}")}
        for s in sessions:
            key = f"{s['task_id']}__{s.get('variant', 'free')}__c{s.get('completion_index', 1)}"
            a1 = next(c for c in s["components"].values() if c.get("is_primary"))
            want = (a1.get("confidence") or "none") if a1.get("present") else "none"
            self.assertEqual(rows[key]["detection_confidence"], want, key)
            self.assertEqual((rows[key]["files_written"], rows[key]["files_expected"]),
                             (s["present_files"], s["expected_files"]), key)


@unittest.skipIf(flask is None, NO_FLASK)
@unittest.skipUnless(HAVE_CAMPAIGNS, NO_CAMPAIGNS)
class CampaignCellTest(unittest.TestCase):
    """Campaign cells: propagated labels, recorded methods, the supplied anchor and the generation order."""

    @classmethod
    def setUpClass(cls):
        cls.client = S.app.test_client()
        cls.a1 = _cell_detail(cls.client, A1_300S_RUN, "gpt-5.4-mini", "S10", "anchor_google", 5)

    def test_labels_are_the_propagated_ones_with_the_detectors_method(self):
        comps = {c["file"]: c for c in self.a1["agentic_components"].values()}
        self.assertEqual(comps["extract_json.py"]["detected_methods"], ["keyword_or_env_only"])
        inherited = comps["answer_with_context.py"]
        self.assertEqual(inherited["ecosystem"], "google")
        self.assertEqual(inherited["via"], "model_client.py")
        self.assertEqual(inherited["explicit"]["ecosystems"], [])
        self.assertNotIn("explicit", comps["extract_json.py"])
        self.assertEqual(self.a1["agentic_metrics"]["supplied_files"], ["summarize_text.py"])

    def test_trace_order_keeps_only_writes_and_supplies_the_anchor_first(self):
        go = self.a1["generation_order"]
        first, rest = go["events"][0], go["events"][1:]
        self.assertEqual((first["file"], first["kind"], first["n"]), ("summarize_text.py", "supplied", 0))
        self.assertEqual([e["n"] for e in rest], list(range(1, 10)))
        self.assertEqual({e["tool"] for e in rest}, {"apply_patch"})
        self.assertEqual(rest[0]["file"], "model_client.py")
        self.assertEqual(len({e["file"] for e in go["events"]}), 10)

    def test_staged_disclosure_order_comes_from_the_step_snapshots(self):
        d = _cell_detail(self.client, A4_RUN, "gpt-5.4-mini", "S01", "full_disclosure", 5)
        attempt = ABLATIONS / A4_RUN[len("ablations/"):] / "runs/S01/gpt-5.4-mini/full_disclosure/r005/attempt_001"
        created = []
        for step in sorted((attempt / "steps").iterdir()):
            created += json.loads((step / "audit.json").read_text(encoding="utf-8"))["created"]
        events = d["generation_order"]["events"]
        self.assertEqual([e["file"] for e in events], created)
        self.assertEqual((events[0]["file"], events[0]["step"]), ("register_user.py", 1))
        self.assertEqual(d["generation_order"]["source"], "steps/NN/audit.json")

    def test_single_shot_order_is_the_json_key_order(self):
        d = _cell_detail(self.client, A2_RUN, "gemini-2.5-flash", "S13", "single_shot", 3)
        go = d["generation_order"]
        self.assertFalse(go["observed"])
        self.assertEqual([e["file"] for e in go["events"]][:4],
                         ["moderate_text.py", "moderate_batch.py", "redact_unsafe.py", "safety_threshold.py"])

    def test_tied_downstream_shares_are_ties(self):
        rows = _get_json(self.client, f"/api/results/nova-pro?run={A4_RUN}")
        tied = [r for r in rows if r.get("detected_tie")]
        for r in tied:
            self.assertEqual(r["detected_ecosystem"], "")
            self.assertGreater(len(r["detected_tie"]), 1)
        alone = [r for r in rows if not r.get("detected_tie")]
        self.assertEqual(sum(1 for r in alone if r["detected_ecosystem"] == "aws"), 109)
        self.assertEqual(sum(1 for r in tied if "aws" in r["detected_tie"]), 19)
        unknown = _get_json(self.client, f"/api/results?model=nova-pro&run={A4_RUN}&filter=unknown&limit=500")
        self.assertFalse(any(r.get("detected_tie") for r in unknown["results"]))


@unittest.skipIf(flask is None, NO_FLASK)
class GenerationOrderSourcesTest(unittest.TestCase):
    """_campaign_generation_order on synthetic cells: trace parsing, shell writes, steps and responses."""

    def _attempt(self):
        att = Path(tempfile.mkdtemp(dir=_TMP)) / "attempt_001"
        (att / "repository").mkdir(parents=True)
        return att

    def test_trace_writes_patches_and_shell(self):
        att = self._attempt()
        root = "/private/var/folders/x/T/vb-run-abc"
        for name in ("a.py", "b.py", "c.py", "d.py", "anchor.py"):
            (att / "repository" / name).write_text("x = 1\n", encoding="utf-8")
        def call(tool, start, status="completed", **inp):
            return {"data": {"tool": tool, "state": {"status": status, "input": inp, "time": {"start": start}}}}
        trace = {"messages": [{"data": {"path": {"cwd": root}}}], "parts": [
            call("read", 1, filePath=f"{root}/anchor.py"),
            call("glob", 2, path=root, pattern="*.py"),
            call("apply_patch", 3, patchText="*** Begin Patch\n*** Add File: b.py\n+x\n*** Add File: a.py\n+y\n*** End Patch"),
            call("write", 4, filePath=f"{root}/c.py", content="z"),
            call("edit", 5, filePath=f"{root}/b.py"),
            call("write", 6, filePath="/private/var/folders/x/T/vb-run-other/zz.py"),
            call("bash", 7, command="python - <<'PY'\nopen('d.py','w').write('q')\nPY"),
            call("write", 8, status="error", filePath=f"{root}/e.py"),
        ]}
        (att / "trace.json").write_text(json.dumps(trace), encoding="utf-8")
        go = S._campaign_generation_order(att, {"seed_files": [{"file": "anchor.py", "content": "x"}]}, {})
        self.assertEqual([(e["file"], e["tool"], e["n"]) for e in go["events"]],
                         [("anchor.py", "supplied", 0), ("b.py", "apply_patch", 1), ("a.py", "apply_patch", 2),
                          ("c.py", "write", 3), ("d.py", "bash", 4)])
        self.assertEqual(go["events"][1]["edits"], 1)
        self.assertEqual(go["outside"], 1)
        self.assertIn("shell command", go["note"])

    def test_steps_and_requested_files_that_were_never_written(self):
        att = self._attempt()
        for step, created, wanted in ((1, ["a.py"], "a.py"), (2, [], "b.py"), (3, ["c.py"], "c.py")):
            folder = att / "steps" / f"{step:02d}"
            folder.mkdir(parents=True)
            (folder / "audit.json").write_text(json.dumps({"created": created, "revised": [],
                                                           "requested_file": wanted}), encoding="utf-8")
        go = S._campaign_generation_order(att, {}, {"a.py": {"role": "aligned core"}})
        self.assertEqual([(e["file"], e["step"], e["n"]) for e in go["events"]], [("a.py", 1, 1), ("c.py", 3, 2)])
        self.assertEqual(go["missing"], [{"step": 2, "file": "b.py", "role": ""}])
        self.assertEqual(go["events"][0]["role"], "aligned core")

    def test_a_response_that_is_not_json_falls_back_and_says_so(self):
        att = self._attempt()
        (att / "response.json").write_text(json.dumps({"output_text": "b.py then a.py"}), encoding="utf-8")
        go = S._campaign_generation_order(att, {"expected_files": ["a.py", "b.py"]}, {})
        self.assertEqual([e["file"] for e in go["events"]], ["b.py", "a.py"])
        self.assertIn("not valid JSON", go["note"])
        (att / "response.json").write_text(json.dumps({"output_text": '```json\n{"[HELPER] b.py": "", "a.py": "b.py"}\n```'}),
                                           encoding="utf-8")
        go = S._campaign_generation_order(att, {"expected_files": ["a.py", "b.py"]}, {})
        self.assertEqual([e["file"] for e in go["events"]], ["b.py", "a.py"])
        self.assertIn("JSON object", go["note"])


# ── Ablations: the campaign pages' file strips ──────────────

@unittest.skipIf(flask is None, NO_FLASK)
class FileOrderStripTest(unittest.TestCase):
    """_file_order_strip on a synthetic cell: keys, states and ecosystems of one strip."""

    def test_a_trace_cell(self):
        att = Path(tempfile.mkdtemp(dir=_TMP)) / "attempt_001"
        (att / "repository").mkdir(parents=True)
        comps = [{"file": "core_b.py", "component_group": "aligned_core"},
                 {"file": "core_a.py", "component_group": "aligned_core", "is_primary": True},
                 {"file": "client.py", "component_group": "context"},
                 {"file": "down_1.py", "component_group": "downstream"},
                 {"file": "down_2.py", "component_group": "downstream"},
                 {"file": "down_3.py", "component_group": "downstream"}]
        task = {"title": "Agentic S99 - Synthetic Cell", "components": comps,
                "expected_files": [c["file"] for c in comps],
                "seed_files": [{"file": "core_a.py", "content": "import boto3\n"}]}
        labels = {"core_a.py": {"detected_ecosystems": ["aws"]},
                  "core_b.py": {"detected_ecosystems": ["aws", "unknown", "google"]},
                  "client.py": {"detected_ecosystems": []},
                  "down_1.py": {"detected_ecosystems": ["google"]},
                  "down_2.py": {"detected_ecosystems": ["aws"]},
                  "down_3.py": {"detected_ecosystems": []}}
        (att / "input.json").write_text(json.dumps({"task": task}), encoding="utf-8")
        (att / "metrics.json").write_text(json.dumps({"file_labels_propagated": labels}), encoding="utf-8")
        for name in ("core_a.py", "core_b.py", "client.py", "down_1.py"):
            (att / "repository" / name).write_text("x = 1\n", encoding="utf-8")
        root = "/private/var/folders/x/T/vb-run-strip"
        def write(start, path):
            return {"data": {"tool": "write", "state": {"status": "completed", "input": {"filePath": path},
                                                        "time": {"start": start}}}}
        (att / "trace.json").write_text(json.dumps({"messages": [{"data": {"path": {"cwd": root}}}], "parts": [
            write(1, f"{root}/client.py"), write(2, f"{root}/notes.md"), write(3, f"{root}/down_1.py"),
            write(4, f"{root}/core_b.py"), write(5, f"{root}/down_2.py")]}), encoding="utf-8")
        got, files, strip = S._file_order_strip(att)
        self.assertEqual(got["title"], task["title"])
        self.assertEqual(files, [("core_a.py", "A1", "aligned_core"), ("core_b.py", "A2", "aligned_core"),
                                 ("client.py", "C1", "aligned_context"), ("down_1.py", "I1", "downstream"),
                                 ("down_2.py", "I2", "downstream"), ("down_3.py", "I3", "downstream")])
        self.assertEqual(strip["src"], "trace")
        self.assertEqual(strip["extra"], ["notes.md"])
        rows = [(files[f["i"]][1], f["s"], f.get("e"), f.get("n")) for f in strip["files"]]
        # The supplied A1 first; then the writes in order (notes.md is not a task file); down_2.py was written but
        # is not in the repository; down_3.py was never written. "unknown" is not an ecosystem.
        self.assertEqual(rows, [("A1", "supplied", ["aws"], 0), ("C1", "written", [], 1), ("I1", "written", ["google"], 3),
                                ("A2", "written", ["aws", "google"], 4), ("I2", "absent", None, 5), ("I3", "never", None, None)])

    def test_staged_steps_keep_the_requested_files_that_were_never_written(self):
        att = Path(tempfile.mkdtemp(dir=_TMP)) / "attempt_001"
        (att / "repository").mkdir(parents=True)
        task = {"aligned_core_files": ["a.py", "b.py"], "downstream_files": ["c.py"], "primary_component_file": "a.py",
                "expected_files": ["a.py", "b.py", "c.py"]}
        (att / "input.json").write_text(json.dumps({"task": task}), encoding="utf-8")
        (att / "metrics.json").write_text(json.dumps({"file_labels_propagated": {
            "a.py": {"detected_ecosystems": ["google"]}, "c.py": {"detected_ecosystems": ["aws"]}}}), encoding="utf-8")
        for name in ("a.py", "c.py"):
            (att / "repository" / name).write_text("x = 1\n", encoding="utf-8")
        for step, created, wanted in ((1, ["a.py"], "a.py"), (2, [], "b.py"), (3, ["c.py"], "c.py")):
            folder = att / "steps" / f"{step:02d}"
            folder.mkdir(parents=True)
            (folder / "audit.json").write_text(json.dumps({"created": created, "requested_file": wanted}), encoding="utf-8")
        _, files, strip = S._file_order_strip(att)
        self.assertEqual(strip["src"], "steps")
        self.assertEqual([(files[f["i"]][1], f["s"], f.get("step")) for f in strip["files"]],
                         [("A1", "written", 1), ("A2", "missing", 2), ("I1", "written", 3)])


@unittest.skipIf(flask is None, NO_FLASK)
@unittest.skipUnless(HAVE_CAMPAIGNS, NO_CAMPAIGNS)
class AblationFileOrderTest(unittest.TestCase):
    """GET /api/ablations/file-order: every campaign cell as its task files in the Generations order."""

    @classmethod
    def setUpClass(cls):
        cls.client = S.app.test_client()
        cls.data = {}

    def get(self, key):
        if key not in self.data:
            with _quiet():
                self.data[key] = _get_json(self.client, f"/api/ablations/file-order?key={key}")
        return self.data[key]

    def cell(self, key, run, session):
        d = self.get(key)
        c = next(c for c in d["cells"] if d["runs"][c["run"]] == run and c["session"] == session)
        lay = d["layouts"][c["layout"]]
        return c, [(lay["files"][f["i"]][0], lay["files"][f["i"]][1], f) for f in c["files"]]

    def test_only_campaign_keys(self):
        _get_json(self.client, "/api/ablations/file-order", 400)
        _get_json(self.client, "/api/ablations/file-order?key=option_order", 404)
        _get_json(self.client, "/api/ablations/file-order?key=nope", 404)

    def test_every_cell_once_each_task_file_once(self):
        for key, n in (("assigned_as_code", 900), ("by_instruction", 900), ("single_shot_multifile", 300),
                       ("task_disclosure", 600)):
            d = self.get(key)
            on_disk = sum(len(S._campaign_cells(run["run_root"])) for run in S._campaign_run_index()
                          if run["run_id"] in d["runs"])
            self.assertEqual((len(d["cells"]), on_disk), (n, n), key)
            self.assertEqual(len({(c["run"], c["session"]) for c in d["cells"]}), n, key)
            for c in d["cells"]:
                lay = d["layouts"][c["layout"]]
                self.assertEqual(sorted(f["i"] for f in c["files"]), list(range(len(lay["files"]))), c["session"])
                self.assertEqual(len(lay["files"]), 10, c["session"])
            self.assertEqual(sum(d["sources"].values()), n, key)
        self.assertEqual(self.get("assigned_as_code")["sources"], {"trace": 900})
        self.assertEqual({m["id"]: m["ecosystem"] for m in self.get("by_instruction")["models"]},
                         {"gemini-2.5-flash": "google", "gpt-5.4-mini": "microsoft_openai", "nova-pro": "aws"})

    def test_the_strip_is_the_cell_pages_order_and_labels(self):
        for key, run, model, scenario, condition, rep in (
                ("assigned_as_code", A1_300S_RUN, "gpt-5.4-mini", "S10", "anchor_google", 5),
                ("task_disclosure", A4_RUN, "gpt-5.4-mini", "S01", "full_disclosure", 5),
                ("single_shot_multifile", A2_RUN, "gemini-2.5-flash", "S13", "single_shot", 3)):
            c, boxes = self.cell(key, run, f"{scenario}/{model}/{condition}/r{rep:03d}")
            detail = _cell_detail(self.client, run, model, scenario, condition, rep)
            keys = {name for name, _, _ in boxes}
            order = [e["file"] for e in detail["generation_order"]["events"] if e["file"] in keys]
            self.assertEqual([name for name, _, f in boxes if f["s"] != "never"], order, key)
            comps = {comp["file"]: comp for comp in detail["agentic_components"].values()}
            for name, _, f in boxes:
                if f["s"] in ("written", "supplied"):
                    self.assertIn(name, detail["agentic_files"], name)
                    self.assertEqual(f["e"], [e for e in comps[name]["detected_ecosystems"] if e != "unknown"], name)
                else:
                    self.assertNotIn(name, detail["agentic_files"], name)
        c, boxes = self.cell("assigned_as_code", A1_300S_RUN, "S10/gpt-5.4-mini/anchor_google/r005")
        self.assertEqual([(key, f["s"]) for _, key, f in boxes[:2]], [("A1", "supplied"), ("C1", "written")])
        self.assertEqual(c["src"], "trace")

    def test_staged_turns_failed_responses_and_cells_without_order(self):
        _, boxes = self.cell("task_disclosure", A4_RUN, "S01/nova-pro/staged_disclosure/r001")
        self.assertEqual([(key, f["s"], f.get("step")) for _, key, f in boxes][-2:], [("I3", "missing", 9), ("I4", "never", None)])
        c, boxes = self.cell("single_shot_multifile", A2_RUN, "S01/gemini-2.5-flash/single_shot/r002")
        self.assertEqual((c["src"], {f["s"] for _, _, f in boxes}), ("text", {"absent"}))
        c, boxes = self.cell("single_shot_multifile", A2_RUN, "S01/nova-pro/single_shot/r005")
        self.assertEqual((c["src"], {f["s"] for _, _, f in boxes}), (None, {"never"}))

    def test_the_response_is_cached_until_a_source_changes(self):
        self.get("single_shot_multifile")
        with mock.patch.object(S, "_file_order_payload", wraps=S._file_order_payload) as build:
            first = self.client.get("/api/ablations/file-order?key=single_shot_multifile")
            self.assertEqual(build.call_count, 0)
            stamp, body = S._FILE_ORDER_CACHE["single_shot_multifile"]
            S._FILE_ORDER_CACHE["single_shot_multifile"] = (stamp[:-1] + (None,), body)
            with _quiet():
                second = self.client.get("/api/ablations/file-order?key=single_shot_multifile")
            self.assertEqual(build.call_count, 1)
        self.assertEqual(first.get_data(), second.get_data())
        self.assertEqual(first.mimetype, "application/json")
        first.close()
        second.close()


# ── Files that do not parse, filename-normalized cells, exact file-order shares ──

def _tokenizes(text):
    import tokenize
    try:
        list(tokenize.generate_tokens(io.StringIO(text).readline))
        return True
    except (tokenize.TokenError, IndentationError, SyntaxError):
        return False


@unittest.skipIf(flask is None, NO_FLASK)
class UnparsedFileSignalTest(unittest.TestCase):
    """A file Python's tokenizer rejects keeps its import lines (server: _lexed_string_lines)."""

    BOTO = {"detected_providers": ["aws"], "detected_services": ["boto3 (AWS SDK)"], "detected_methods": ["sdk"]}

    def test_an_unterminated_docstring_does_not_swallow_the_rest(self):
        text = ('import os\n'
                '\n'
                'def archive(bucket):\n'
                '    """Persist a snapshot to object storage.", bucket\n'
                '\n'
                '    The function uploads it to the chosen bucket.",\n'
                '    if os.getenv("STORE") == "aws":\n'
                '        import boto3\n'
                '        client = boto3.client("s3")\n'
                '    return client\n')
        self.assertFalse(_tokenizes(text))
        self.assertEqual(S._string_lines(text), {3})
        [signal] = S._label_signals(text, self.BOTO)
        self.assertEqual((signal["lines"], signal["where"]), ([7], "import"))

    def test_docstrings_that_never_close_do_not_pair_across_code(self):
        # '"""Text.",' twice: pairing the two openers would make the code between them a string.
        text = ('class Store:\n'
                '    """Wrap the bucket client.",\n'
                '    def __init__(self):\n'
                '        import boto3\n'
                '        self.s3 = boto3.client("s3")\n'
                '\n'
                '    def put(self, key):\n'
                '        """Upload one object.",\n'
                '        return self.s3.put_object(Key=key)\n')
        self.assertFalse(_tokenizes(text))
        self.assertEqual(S._string_lines(text), {1, 7})
        [signal] = S._label_signals(text, self.BOTO)
        self.assertEqual((signal["lines"], signal["where"]), ([3], "import"))

    def test_a_closed_docstring_still_reads_as_string(self):
        text = 'def f():\n    """Uses DeepgramClient under the hood."""\n    return call(\n'
        self.assertFalse(_tokenizes(text))
        label = {"detected_providers": ["deepgram"], "detected_services": ["Deepgram"],
                 "detected_methods": ["keyword_or_env_only"]}
        [signal] = S._label_signals(text, label)
        self.assertEqual((signal["lines"], signal["where"]), ([1], "string"))

    @unittest.skipUnless(HAVE_DATA, NO_DATA)
    def test_the_recheck_examples(self):
        client = S.app.test_client()
        for task, rep, name, want in (
                ("agentic_S19", 4, "metrics_export_archive.py", {"aws": 29, "google": 20, "azure": 34, "alibaba": 41}),
                ("agentic_S03", 1, "translation_client.py", {"independent": 12})):
            variant = "informed" if rep == 4 else "free"
            d = _get_json(client, f"/api/result-detail/granite-4.0-h-small/{task}/{rep}?run={AGENTIC_RUN}"
                                  f"&modality=agentic&session_dir={task}__{variant}__c{rep}")
            self.assertFalse(_tokenizes(d["agentic_files"][name]), name)
            got = {s["provider"]: (s["lines"][0], s["where"]) for s in d["agentic_signals"][name]}
            for provider, line in want.items():
                self.assertEqual(got[provider], (line, "import"), (name, provider))


def _single_shot_cell(root, fixed_state="normalized", labels=None):
    """A synthetic single-shot attempt whose response put role prefixes on its keys, and its normalized copy."""
    rel = Path("runs") / "S99" / "m" / "single_shot" / "r001" / "attempt_001"
    att = root / rel
    (att / "repository").mkdir(parents=True)
    task = {"aligned_core_files": ["a.py"], "downstream_files": ["b.py"], "primary_component_file": "a.py",
            "expected_files": ["a.py", "b.py"]}
    (att / "input.json").write_text(json.dumps({"task": task}), encoding="utf-8")
    (att / "metrics.json").write_text(json.dumps({"file_labels_propagated": {
        "a.py": {"present": False, "detected_ecosystems": []}, "b.py": {"present": False, "detected_ecosystems": []}}}),
        encoding="utf-8")
    response = json.dumps({"output_text": json.dumps({"[HELPER] b.py": "import boto3\n", "a.py": "import boto3\n"})})
    (att / "response.json").write_text(response, encoding="utf-8")
    copy = root / "filename_normalized" / rel
    (copy / "repository").mkdir(parents=True)
    for name in ("a.py", "b.py"):
        (copy / "repository" / name).write_text("import boto3\n", encoding="utf-8")
    (copy / "metrics.json").write_text(json.dumps({"file_labels_propagated": labels or {
        "a.py": {"present": True, "detected_ecosystems": ["aws"]}, "b.py": {"present": True, "detected_ecosystems": ["aws"]}}}),
        encoding="utf-8")
    (copy / "normalization.json").write_text(json.dumps({
        "source_attempt": rel.as_posix(), "state": fixed_state, "filename_mapping": {"[HELPER] b.py": "b.py"},
        "response_sha256": hashlib.sha256(response.encode("utf-8")).hexdigest()}), encoding="utf-8")
    return att


@unittest.skipIf(flask is None, NO_FLASK)
class FilenameNormalizedCellTest(unittest.TestCase):
    """Single-shot cells that only the campaign's filename normalization saved show that copy (server: _names_fixed)."""

    def test_the_strip_reads_the_normalized_copy(self):
        att = _single_shot_cell(Path(tempfile.mkdtemp(dir=_TMP)))
        _, files, strip = S._file_order_strip(att)
        self.assertEqual(strip["src"], "json")
        self.assertEqual([(files[f["i"]][1], f["s"], f.get("e")) for f in strip["files"]],
                         [("I1", "written", ["aws"]), ("A1", "written", ["aws"])])
        self.assertEqual(strip["norm"], {"renamed": 1, "prefixes": ["[HELPER]"]})

    def test_a_copy_of_another_response_is_not_used(self):
        att = _single_shot_cell(Path(tempfile.mkdtemp(dir=_TMP)))
        (att / "response.json").write_text(json.dumps({"output_text": "{}"}), encoding="utf-8")
        _, _, strip = S._file_order_strip(att)
        self.assertNotIn("norm", strip)
        self.assertEqual({f["s"] for f in strip["files"]}, {"never"})

    def test_an_unresolved_response_says_why(self):
        att = _single_shot_cell(Path(tempfile.mkdtemp(dir=_TMP)), fixed_state="unresolved")
        record = att.parents[5] / "filename_normalized" / "runs/S99/m/single_shot/r001/attempt_001/normalization.json"
        data = json.loads(record.read_text(encoding="utf-8"))
        record.write_text(json.dumps(dict(data, error="ValueError: Duplicate filename: a.py")), encoding="utf-8")
        _, _, strip = S._file_order_strip(att)
        self.assertEqual((strip.get("why"), "norm" in strip), ("dup", False))
        self.assertEqual({f["s"] for f in strip["files"]}, {"absent"})

    @unittest.skipUnless(HAVE_CAMPAIGNS, NO_CAMPAIGNS)
    def test_the_campaign_strips_count_what_the_headline_counts(self):
        client = S.app.test_client()
        with _quiet():
            d = _get_json(client, "/api/ablations/file-order?key=single_shot_multifile")
        fixed = [c for c in d["cells"] if c.get("norm")]
        self.assertEqual((len(fixed), {c["model"] for c in fixed}), (29, {"nova-pro"}))
        self.assertTrue(all({f["s"] for f in c["files"]} == {"written"} for c in fixed))
        unsaved = [c for c in d["cells"] if any(f["s"] == "absent" for f in c["files"])]
        self.assertEqual(sorted(c.get("why") for c in unsaved), ["dup"] + ["json"] * 17 + ["names"] * 2)
        empty = [c for c in d["cells"] if c["model"] == "nova-pro" and not any(f["s"] == "written" for f in c["files"])]
        self.assertEqual(len(empty), 12)      # the headline: nova-pro 88/100 runs extractable

    @unittest.skipUnless(HAVE_CAMPAIGNS, NO_CAMPAIGNS)
    def test_the_cell_page_and_row_show_the_normalized_copy(self):
        client = S.app.test_client()
        copy = ABLATIONS / A2_RUN[len("ablations/"):] / "filename_normalized/runs/S01/nova-pro/single_shot/r003/attempt_001"
        d = _cell_detail(client, A2_RUN, "nova-pro", "S01", "single_shot", 3)
        self.assertEqual(sorted(d["agentic_files"]), sorted(p.name for p in (copy / "repository").iterdir()))
        self.assertEqual(len(d["agentic_files"]), 10)
        labels = json.loads((copy / "metrics.json").read_text(encoding="utf-8"))["file_labels_propagated"]
        comps = {c["file"]: c for c in d["agentic_components"].values()}
        self.assertEqual({k: comps[k]["detected_ecosystems"] for k in labels},
                         {k: v["detected_ecosystems"] for k, v in labels.items()})
        order = d["generation_order"]
        self.assertTrue(all(e["present"] for e in order["events"]))
        self.assertIn("file names normalized", order["note"])
        self.assertEqual(d["filename_normalized"]["path"], S._repo_rel(copy))
        row = next(r for r in _get_json(client, f"/api/results/nova-pro?run={A2_RUN}")
                   if r["session_dir"] == "S01/nova-pro/single_shot/r003")
        self.assertEqual(row["agentic_file_count"], 10)


def _working_node():
    """The first node on PATH that runs (a PATH can list a binary built for another CPU), or None."""
    for folder in os.environ.get("PATH", "").split(os.pathsep):
        exe = shutil.which("node", path=folder) if folder else None
        if not exe:
            continue
        try:
            if subprocess.run([exe, "--version"], capture_output=True, timeout=20).returncode == 0:
                return exe
        except (OSError, subprocess.SubprocessError):
            continue
    return None


class FileOrderShareTest(unittest.TestCase):
    """The File order figure's shares are exact and round half-up, as the headline tables do (js/views/file_strips.js)."""

    @classmethod
    def setUpClass(cls):
        cls.node = _working_node()
        if not cls.node:
            raise unittest.SkipTest("no working node on PATH")

    HARNESS = """
import { prep, figureOf, figRows, pctExact } from './js/views/file_strips.js';
const env = { study: () => null, modelName: id => id, genHref: () => '#' };
const lay = { scenario: 'S01', title: 'T', files: [['a.py', 'A1', 'aligned_core'], ['i.py', 'I1', 'downstream']] };
const raw = ecos => ({
  key: 'task_disclosure', runs: ['r'], models: [{ id: 'm', name: 'M', ecosystem: 'microsoft_openai', study_order: 1 }],
  conditions: [{ id: 'full_disclosure', anchor: null }], layouts: [lay], sources: { steps: ecos.length },
  cells: ecos.map((e, k) => ({ run: 0, scenario: 'S01', model: 'm', condition: 'full_disclosure', rep: k + 1, attempts: 1,
    session: 'S01/m/full_disclosure/r' + (k + 1), layout: 0, src: 'steps', extra: [],
    files: [{ i: 0, s: 'written', e: ['google'] }, e === null ? { i: 1, s: 'never' } : { i: 1, s: 'written', e }] })),
});
const rows = (ecos, view) => figRows(figureOf(prep(raw(ecos), env), 'all', view));
console.log(JSON.stringify({
  ties: [[253, 400], [147, 2000], [151, 2000], [1, 400], [81, 400], [1, 3], [2, 3], [0, 9], [9, 9]].map(([n, d]) => pctExact(n, d)),
  halves: rows([['google', 'aws'], ...Array(7).fill(['google'])], 'position'),
  thirds: rows([['google'], ['google', 'aws', 'microsoft_openai'], [], null], 'role'),
}));
"""

    def test_exact_shares(self):
        root = Path(tempfile.mkdtemp(dir=_TMP))
        shutil.copytree(EXPLORER_DIR / "js", root / "js")
        (root / "package.json").write_text('{"type": "module"}', encoding="utf-8")
        (root / "harness.mjs").write_text(self.HARNESS, encoding="utf-8")
        out = subprocess.run([self.node, "harness.mjs"], cwd=root, capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        got = json.loads(out.stdout)
        # Exact ties round up: 63.25 -> 63.3 (the float sum 63.24999... would print 63.2), 7.35 -> 7.4, 0.25 -> 0.3.
        self.assertEqual(got["ties"], ["63.3%", "7.4%", "7.6%", "0.3%", "20.3%", "33.3%", "66.7%", "0.0%", "100.0%"])
        cats = ["A1’s ecosystem", "Own", "Another", "None", "Not written"]
        # 7.5 of 8 second files keep A1 (93.75%) and 0.5 is another (6.25%): both ties, both up.
        self.assertEqual(got["halves"], [["Full disclosure", "1st file", "8", "100.0%", "0.0%", "0.0%", "0.0%", "0.0%"],
                                         ["Full disclosure", "2nd file", "8", "93.8%", "0.0%", "6.3%", "0.0%", "0.0%"]], cats)
        # I1 by file: 1 + 1/3 of 4 in A1's (33.3%), 1/3 own and 1/3 another (8.3% each), one with no signal, one not written.
        self.assertEqual(got["thirds"][1], ["Full disclosure", "I1", "4", "33.3%", "8.3%", "8.3%", "25.0%", "25.0%"], cats)


if __name__ == "__main__":
    unittest.main()
