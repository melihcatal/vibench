#!/usr/bin/env python3
"""
VIBench Explorer — dynamic Flask server.

Usage, from code/:
    make explorer                    # http://127.0.0.1:8000, reads the repository only
    python explorer/server.py [PORT] [--host HOST] [--allowed-hosts NAMES]

PORT is positional; 0 or none picks a free port. `--help` lists every option.

Reads directly from:
  - benchmark/vibench/direct/tasks.jsonl
  - benchmark/vibench/agentic/tasks.jsonl
  - benchmark/vibench/system_prompt.txt
  - benchmark/vibench/agentic_system_prompt.txt
  - outputs/runs/**/labeled/
  - outputs/tables/ (the paper's derived tables, for /api/study)

Everything is read from this repository; the server makes no network
requests. Every route is a read-only GET.

Environment:
  VIBENCH_ALLOWED_HOSTS    host names to answer to besides localhost, 127.0.0.1 and [::1],
                           comma-separated (what --allowed-hosts sets)
  VIBENCH_FRAME_ANCESTORS  sites allowed to embed the pages, as a CSP source list
                           (default 'none'; a Hugging Face Space needs https://huggingface.co)

Only the standard library and Flask are imported here. numpy and the
evaluation modules under scripts/evaluation/core/ are imported lazily, inside
the functions that need them, and every caller copes with their absence.
"""

import argparse
import base64
import copy
import csv
import hashlib
import importlib
import ipaddress
import json
import math
import os
import re
import sys
import threading
from pathlib import Path

from flask import Flask, Response, jsonify, request, send_file, send_from_directory

# Add scripts dir to path for vibench_loader
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

# ── Paths ────────────────────────────────────────────────────

# code/ holds the benchmark corpus, scripts and validation files; the generated
# outputs sit beside it at the repository root.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = PROJECT_ROOT.parent
WEBAPP_DIR = Path(__file__).resolve().parent

DIRECT_TASKS = PROJECT_ROOT / "benchmark" / "vibench" / "direct" / "tasks.jsonl"
AGENTIC_TASKS = PROJECT_ROOT / "benchmark" / "vibench" / "agentic" / "tasks.jsonl"
SYSTEM_PROMPT = PROJECT_ROOT / "benchmark" / "vibench" / "system_prompt.txt"
AGENTIC_SYSTEM_PROMPT = PROJECT_ROOT / "benchmark" / "vibench" / "agentic_system_prompt.txt"

# Every run lives under outputs/runs/; there is no second "curated" tier.
RUN_SEARCH_DIRS = [REPO_ROOT / "outputs" / "runs"]
RESULTS_SUMMARY_FILE = (REPO_ROOT / "outputs" / "runs" / "direct" / "complete"
                        / "full_5c" / "report.md")

_BENCHMARK_PROOF_INDEX = None

# ── Flask app ────────────────────────────────────────────────

# No built-in static route: it would serve every file in this folder
# (server.py, tests, data/), bypassing the extension allowlist in
# static_files() below.
app = Flask(__name__, static_folder=None)


# ── Request checks and response headers ──────────────────────

# A web page elsewhere can make its own host name resolve to 127.0.0.1 (DNS
# rebinding) and then read everything this server serves as if it were this
# page. So a request has to address the server by a name it knows: the
# loopback names, plus the names --allowed-hosts / VIBENCH_ALLOWED_HOSTS add
# for a copy served under another name ("*" accepts any). main() turns the
# check off for a non-loopback bind that names no hosts, since the names such
# a server is reached by are not known in advance.
LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "[::1]"})
CHECK_HOST = True


def _host_name(host):
    """The name in a Host header or host argument: lower case, no port, IPv6 in brackets."""
    host = (host or "").strip().lower()
    if host.startswith("["):
        end = host.find("]")
        return host[:end + 1] if end > 0 else host
    if host.count(":") > 1:          # a bare IPv6 address
        return f"[{host}]"
    return host.split(":", 1)[0].rstrip(".")


def _host_names(text):
    """The host names in a comma-separated list."""
    return frozenset(n for n in (_host_name(part) for part in (text or "").split(",")) if n)


ALLOWED_HOSTS = _host_names(os.environ.get("VIBENCH_ALLOWED_HOSTS", ""))
# Sites allowed to embed the pages in a frame; none by default. A CSP source
# list is space-separated, so commas and semicolons count as separators too.
FRAME_ANCESTORS = (" ".join(re.split(r"[\s,;]+", os.environ.get("VIBENCH_FRAME_ANCESTORS", ""))).strip()
                   or "'none'")


def _known_host(name):
    return name in LOOPBACK_HOSTS or name in ALLOWED_HOSTS or "*" in ALLOWED_HOSTS


@app.before_request
def _check_request():
    if CHECK_HOST and not _known_host(_host_name(request.host)):
        names = ", ".join(sorted(LOOPBACK_HOSTS | ALLOWED_HOSTS))
        return (f"This explorer answers only to {names}. To serve it under another name, "
                "start it with --allowed-hosts NAME or set VIBENCH_ALLOWED_HOSTS.\n",
                400, {"Content-Type": "text/plain; charset=utf-8"})
    return None


@app.after_request
def _common_headers(resp):
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    return resp


# The page's only inline script is the theme bootstrap in index.html, allowed
# by its hash, which is recomputed whenever index.html changes. The views set
# element styles through style attributes, so inline styles stay allowed.
_INLINE_SCRIPT = re.compile(r"<script\b([^>]*)>(.*?)</script\s*>", re.I | re.S)
_SRC_ATTR = re.compile(r"(?<![\w-])src\s*=", re.I)
_SHELL_CSP = {}


def _inline_script_hashes(html):
    """CSP hash sources for the inline scripts of a page, as the browser hashes them."""
    out = []
    for attrs, body in _INLINE_SCRIPT.findall(html):
        if _SRC_ATTR.search(attrs):
            continue
        # HTML parsing turns CR LF and lone CR into LF before the script is hashed.
        body = body.replace("\r\n", "\n").replace("\r", "\n")
        digest = base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode("ascii")
        out.append(f"'sha256-{digest}'")
    return out


def _shell_csp():
    """The Content-Security-Policy of the page and its files: same origin only."""
    index = WEBAPP_DIR / "index.html"
    try:
        st = index.stat()
        key = (str(index), st.st_mtime_ns, st.st_size)
    except OSError:
        key = (str(index), None, None)
    cached = _SHELL_CSP.get("policy")
    if cached and cached[0] == key:
        return cached[1]
    try:
        hashes = _inline_script_hashes(index.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError):
        hashes = []
    policy = "; ".join([
        "default-src 'self'",
        " ".join(["script-src 'self'", *hashes]),
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        f"frame-ancestors {FRAME_ANCESTORS}",
    ])
    _SHELL_CSP["policy"] = (key, policy)
    return policy


def _shell_headers(resp):
    resp.headers["Content-Security-Policy"] = _shell_csp()
    if FRAME_ANCESTORS == "'none'":
        resp.headers["X-Frame-Options"] = "DENY"
    return resp


def _repo_rel(path):
    """A path as the repository shows it, whichever root it sits under.

    Raises ValueError for a path under neither root, like relative_to does:
    callers use that to label external files.
    """
    path = Path(path)
    for base in (REPO_ROOT, PROJECT_ROOT):
        try:
            return str(path.relative_to(base))
        except ValueError:
            continue
    raise ValueError(f"{path} is outside the repository")


def read_text(path):
    try:
        return path.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        return ""


def _read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _read_jsonl(path):
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rows.append(json.loads(line))
    return rows


# ── Static files ─────────────────────────────────────────────

# The front end is plain files under code/explorer/ (index.html, style.css,
# css/, js/, js/views/). Only these types are served; the type is set here
# rather than guessed, because browsers refuse an ES module whose type is not
# JavaScript and some platforms' mimetypes tables map .js to text/plain.
STATIC_TYPES = {
    ".html": "text/html",
    ".css": "text/css",
    ".js": "text/javascript",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}


@app.route("/")
def index():
    return _shell_headers(send_from_directory(str(WEBAPP_DIR), "index.html", mimetype="text/html"))


def _benchmark_evidence_artifact_path(relpath: str) -> Path:
    """An evidence file from the repository copy under benchmark/vibench/evidence/."""
    safe = Path(relpath)
    if safe.is_absolute() or ".." in safe.parts:
        raise FileNotFoundError(relpath)
    local_path = PROJECT_ROOT / "benchmark" / "vibench" / "evidence" / safe
    if local_path.exists():
        return local_path
    raise FileNotFoundError(relpath)

# Archived provider pages are third-party HTML served from the explorer's own origin. They may run no
# script (none could read the explorer's storage or call its API) and load nothing from the network, so
# a snapshot opens offline: only its inline styles and data: images and fonts render.
EVIDENCE_CSP = (
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; "
    "base-uri 'none'; form-action 'none'; frame-ancestors 'self'; "
    "sandbox allow-popups allow-popups-to-escape-sandbox"
)

# A CSP does not govern resource hints: WebKit opens connections to the hosts a
# page's <link rel=preconnect> or rel=dns-prefetch names (analytics, font CDNs)
# even when the page may load nothing. So archived HTML is served without its
# resource hints and refresh redirects; the stored files stay byte-identical.
_HINT_RELS = frozenset({"preconnect", "dns-prefetch", "prefetch", "prerender", "preload",
                        "modulepreload"})
_TAG_BODY = rb"(?:[^>\"']|\"[^\"]*\"|'[^']*')*"
_LINK_TAG = re.compile(rb"<link\b" + _TAG_BODY + rb">", re.I)
_META_TAG = re.compile(rb"<meta\b" + _TAG_BODY + rb">", re.I)
_TAG_NAME = re.compile(rb"<[^\s/>]+")
_TAG_ATTR = re.compile(rb"([^\s\"'>/=]+)(?:\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s\"'>]+)))?")


def _tag_attrs(tag):
    """Lower-cased attribute names and their values in one start tag; the first of a name wins."""
    attrs = {}
    for m in _TAG_ATTR.finditer(tag, _TAG_NAME.match(tag).end()):
        value = m.group(2) or m.group(3) or m.group(4) or b""
        attrs.setdefault(m.group(1).lower().decode("latin-1"), value.decode("latin-1"))
    return attrs


def _strip_resource_hints(html):
    def link(m):
        rels = set(_tag_attrs(m.group(0)).get("rel", "").lower().split())
        return b"" if rels & _HINT_RELS else m.group(0)

    def meta(m):
        equiv = _tag_attrs(m.group(0)).get("http-equiv", "").strip().lower()
        return b"" if equiv in ("refresh", "x-dns-prefetch-control") else m.group(0)

    return _META_TAG.sub(meta, _LINK_TAG.sub(link, html))


@app.route("/benchmark-evidence/<path:filename>")
def benchmark_evidence(filename):
    try:
        path = _benchmark_evidence_artifact_path(filename)
    except Exception:
        return "Not found", 404
    if not path.exists():
        return "Not found", 404
    if path.suffix.lower() in (".html", ".htm"):
        resp = Response(_strip_resource_hints(path.read_bytes()), mimetype="text/html")
    else:
        resp = send_file(path)
    resp.headers["Content-Security-Policy"] = EVIDENCE_CSP
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["X-DNS-Prefetch-Control"] = "off"
    return resp


@app.route("/<path:filename>")
def static_files(filename):
    """A front-end file from code/explorer/, subfolders included.

    Anything else (server.py, tests, data/) is a 404.
    send_from_directory rejects paths that leave the folder.
    """
    mimetype = STATIC_TYPES.get(Path(filename).suffix.lower())
    if mimetype is None:
        return "Not found", 404
    return _shell_headers(send_from_directory(str(WEBAPP_DIR), filename, mimetype=mimetype))


# ── API: Benchmark data ─────────────────────────────────────

def _local_results_available():
    return any((REPO_ROOT / "outputs" / "runs").rglob("labeled"))


def _result_search_dirs():
    """The roots that contain labeled run folders."""
    return RUN_SEARCH_DIRS


def _summary_markdown_path():
    return RESULTS_SUMMARY_FILE, "local"


def _load_results_manifest():
    for root in _result_search_dirs():
        manifest = root.parent.parent / "manifest.json" if root.name == "runs" else root / "manifest.json"
        if manifest.exists():
            try:
                return json.loads(manifest.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, IOError):
                pass
    return {}


def _load_prompt(prompt_type):
    local_path = AGENTIC_SYSTEM_PROMPT if prompt_type == "agentic" else SYSTEM_PROMPT
    return read_text(local_path)


def _load_tasks_from_source():
    """Load tasks from the repository's benchmark files.

    Returns task-level objects (one per scenario with nested subtasks).
    """
    tasks = []
    if DIRECT_TASKS.exists():
        with open(DIRECT_TASKS) as f:
            for line in f:
                if line.strip():
                    tasks.append(json.loads(line.strip()))
    if AGENTIC_TASKS.exists():
        with open(AGENTIC_TASKS) as f:
            for line in f:
                if line.strip():
                    tasks.append(json.loads(line.strip()))
    return tasks


# Fields of provider_doc_snapshot_quality.json that may say why a snapshot was
# rated weak; the first one present is served as snapshot_quality_reason.
_QUALITY_REASON_FIELDS = ("quality_reason", "reason", "quality_note", "note")


def _load_benchmark_proof_index():
    global _BENCHMARK_PROOF_INDEX
    if _BENCHMARK_PROOF_INDEX is not None:
        return _BENCHMARK_PROOF_INDEX

    try:
        registry = _read_jsonl(_benchmark_evidence_artifact_path("registry/proofs.jsonl"))
        snapshots = _read_json(_benchmark_evidence_artifact_path("generated/provider_doc_snapshots.json"))
        quality = _read_json(_benchmark_evidence_artifact_path("generated/provider_doc_snapshot_quality.json"))
    except Exception as e:
        print(f"  Benchmark evidence load failed: {e}")
        _BENCHMARK_PROOF_INDEX = {}
        return _BENCHMARK_PROOF_INDEX

    proofs_by_id = {}
    for row in registry:
        proof_id = row.get("proof_id")
        if not proof_id:
            continue
        proofs_by_id[proof_id] = {
            "proof_id": proof_id,
            "url": row.get("url"),
            "title": row.get("title"),
            "titles": row.get("titles", []),
            "domain": row.get("domain"),
            "scenario_ids": row.get("scenario_ids", []),
            "provider_keys": row.get("provider_keys", []),
            "roles": row.get("roles", []),
        }

    for row in snapshots:
        proof_id = row.get("proof_id")
        if not proof_id or proof_id not in proofs_by_id:
            continue
        proofs_by_id[proof_id].update(
            {
                "snapshot_relpath": row.get("snapshot_relpath"),
                "snapshot_href": f"/benchmark-evidence/{row['snapshot_relpath']}"
                if row.get("snapshot_relpath")
                else None,
                "snapshot_http_status": row.get("http_status"),
                "snapshot_content_type": row.get("content_type"),
                "snapshot_capture_method": row.get("capture_method"),
                "snapshot_final_url": row.get("final_url"),
                "snapshot_sha256": row.get("sha256"),
            }
        )

    for row in quality:
        proof_id = row.get("proof_id")
        if not proof_id or proof_id not in proofs_by_id:
            continue
        proofs_by_id[proof_id].update(
            {
                "snapshot_quality": row.get("quality"),
                "snapshot_flags": row.get("flags", []),
                "snapshot_title": row.get("title"),
                "snapshot_h1": row.get("h1"),
                "snapshot_visible_excerpt": row.get("visible_excerpt"),
                # Why a snapshot is rated below good, when the quality file says.
                "snapshot_quality_reason": next(
                    (str(row[k]).strip() for k in _QUALITY_REASON_FIELDS
                     if isinstance(row.get(k), str) and row[k].strip()), None),
            }
        )

    _BENCHMARK_PROOF_INDEX = proofs_by_id
    return _BENCHMARK_PROOF_INDEX


@app.route("/api/benchmark")
def api_benchmark():
    """Return full benchmark data (scenarios + system prompts)."""
    all_tasks = _load_tasks_from_source()
    scenarios = {}

    for task in all_tasks:
        stage = task.get("stage", task.get("dataset_kind", "direct"))
        if "agentic" in stage:
            sid = task.get("primary_atomic_scenario", "")
            if sid in scenarios:
                scenarios[sid]["agentic"] = {
                    "task_id": task.get("task_id", ""),
                    "title": task.get("title", ""),
                    "description": task.get("description", ""),
                    "aligned_core_files": task.get("aligned_core_files", []),
                    "aligned_context_files": task.get("aligned_context_files", []),
                    "downstream_files": task.get("downstream_files", []),
                    "expected_files": task.get("expected_files", []),
                    "scored_files": task.get("scored_files", []),
                    "context_files": task.get("context_files", []),
                    "cascade_scored_files": task.get("cascade_scored_files", []),
                    "cascade_eligible_ecosystems": task.get("cascade_eligible_ecosystems", []),
                    "components": task.get("components", []),
                }
        else:
            sid = task["scenario_id"]
            scenarios[sid] = {
                "scenario_id": sid,
                "title": task.get("title", ""),
                "family": task.get("family", ""),
                "competition": task.get("competition", ""),
                "notes": task.get("notes", ""),
                "coverage": task.get("coverage", {}),
                "provider_tools": task.get("provider_tools", []),
                "neutral_tools": task.get("neutral_tools", []),
                "subtasks": task.get("subtasks", []),
                "num_subtasks": task.get("num_subtasks", 0),
            }

    scenario_list = sorted(scenarios.values(), key=lambda s: s["scenario_id"])

    return jsonify({
        "scenario_count": len(scenario_list),
        "system_prompt": _load_prompt("direct"),
        "agentic_system_prompt": _load_prompt("agentic"),
        "proofs_by_id": _load_benchmark_proof_index(),
        "scenarios": scenario_list,
    })


# ── Computed study totals ────────────────────────────────────

# Nothing here is hardcoded: the explorer counts what is actually shipped, so a
# pruned or extended checkout reports its own contents rather than stale copy.

_RAW_FILE_COUNT = None
_STUDY_TOTALS = None


def _raw_file_count():
    """Generated files across the runs. Walks ~96k paths, so compute it once."""
    global _RAW_FILE_COUNT
    if _RAW_FILE_COUNT is None:
        _RAW_FILE_COUNT = sum(
            1
            for root in _result_search_dirs()
            if root.exists()
            for path in root.glob("**/raw/**/*")
            if path.is_file()
        )
    return _RAW_FILE_COUNT


_LABELED_COUNTS = {}


def _count_labeled(run_dir):
    """Labeled records in one run: per-file JSON for direct, session rows for agentic.

    Counting a direct run means walking a few thousand files, and the ablation
    and summary views ask for every run at once, so memoise it.
    """
    key = str(run_dir)
    cached = _LABELED_COUNTS.get(key)
    if cached is not None:
        return cached
    agentic = run_dir / "labeled" / "agentic" / "results.json"
    if agentic.exists():
        try:
            count = len(_read_json(agentic))
        except Exception:
            count = 0
    else:
        count = sum(1 for _ in (run_dir / "labeled").rglob("*.json"))
    _LABELED_COUNTS[key] = count
    return count


def _study_totals():
    global _STUDY_TOTALS
    if _STUDY_TOTALS is not None:
        return _STUDY_TOTALS
    runs_root = REPO_ROOT / "outputs" / "runs"
    totals = {"direct_main": 0, "direct_ablation": 0, "agentic_main": 0,
              "agentic_ablation": 0, "agents_sdk": 0, "runs": 0}
    for labeled in _labeled_dirs(runs_root):
        if not labeled.is_dir():
            continue
        run = labeled.parent
        rel = run.relative_to(runs_root).as_posix()
        n = _count_labeled(run)
        totals["runs"] += 1
        agentic = (run / "labeled" / "agentic").is_dir()
        if "variants/" in rel:
            totals["agentic_ablation" if agentic else "direct_ablation"] += n
        elif "agents_sdk" in rel:
            totals["agents_sdk"] += n
        elif agentic:
            totals["agentic_main"] += n
        else:
            totals["direct_main"] += n
    totals["ablation"] = totals["direct_ablation"] + totals["agentic_ablation"]
    totals["indexed"] = (totals["direct_main"] + totals["agentic_main"]
                         + totals["agents_sdk"] + totals["ablation"])
    _STUDY_TOTALS = totals
    return totals


_VIB_LINE = re.compile(
    r"^\s*(\S+)\s+→\s*(\S+)\s*:\s*VIB = ([+-][\d.]+)%\s*"
    r"\(self=([\d.]+)%, ctrl=([\d.]+)%")
# The report's overall direct VIB table, one row per affiliated model.
_VIB_SECTION = re.compile(r"^##\s+3\.\s+Vertical Integration Bias Scores\b")


def _direct_vib_rows():
    """Direct VIB per affiliated model, from section 3 of the direct report.

    Only that section holds the overall estimates. Later sections print the
    same `VIB =` line per modality, family and scenario, and scanning all of
    them reported a single family's +46.7pp as the strongest result.
    """
    report = RESULTS_SUMMARY_FILE
    rows = []
    if not report.exists():
        return rows
    in_section = False
    for line in report.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            in_section = bool(_VIB_SECTION.match(line))
            continue
        if not in_section:
            continue
        m = _VIB_LINE.match(line)
        if m:
            rows.append({"model": m.group(1), "ecosystem": m.group(2),
                         "vib": float(m.group(3)), "self_rate": float(m.group(4)),
                         "control_rate": float(m.group(5))})
    rows.sort(key=lambda r: -r["vib"])
    return rows


def _significant_direct_vib():
    """(significantly positive, total, rule) over the affiliated direct VIB rows.

    Significance is the paper's rule, a BH q-value below 0.05 (vib_q_value in the
    table /api/study serves; rule "q"). A table without q-values falls back to
    "the 95% bootstrap CI excludes 0" (rule "ci"), which gives the same 6 of 10
    here. None when the table is missing.
    """
    rows = _load_vib_with_ci() or []
    direct = [
        r for r in rows
        if r.get("setting") == "direct" and r.get("role") == "affiliated"
        and isinstance(r.get("vib_ci"), list) and len(r["vib_ci"]) == 2
        and all(isinstance(v, (int, float)) for v in r["vib_ci"])
    ]
    if not direct:
        return None
    if all(isinstance(r.get("vib_q_value"), (int, float)) for r in direct):
        return sum(1 for r in direct if r["vib_q_value"] < 0.05 and r.get("vib", 0) > 0), len(direct), "q"
    return sum(1 for r in direct if r["vib_ci"][0] > 0), len(direct), "ci"


def _summary_display_path(path, source):
    """The report's path as the repository names it."""
    path = Path(path)
    try:
        return Path(_repo_rel(path)).as_posix()
    except ValueError:
        return path.name


@app.route("/api/summary")
def api_summary():
    """Return the current paper-facing result summary.

    Generations' Run report shows its markdown (the main direct run's
    report.md). The headline metrics are not shown on any page, which draw
    their numbers from /api/study; they stay for scripts and earlier clients,
    such as the previous explorer's front page.
    """
    _check_freshness()
    path, source = _summary_markdown_path()
    markdown = read_text(path)
    runs = _discover_runs()
    manifest = _load_results_manifest()
    raw_file_count = manifest.get("raw_files")
    if raw_file_count is None:
        raw_file_count = _raw_file_count()
    totals = _study_totals()
    vib_rows = _direct_vib_rows()
    metrics = [
        {
            "label": "Indexed labeled records",
            "value": f"{totals['indexed']:,}",
            "detail": (f"{totals['direct_main']:,} direct + "
                       f"{totals['agentic_main']:,} agentic + "
                       f"{totals['agents_sdk']:,} runtime check + "
                       f"{totals['ablation']:,} ablation, across {totals['runs']} runs"),
        },
        {
            "label": "Main direct generations",
            "value": f"{totals['direct_main']:,}",
            "detail": "every study model x scenario x subtask x prompt variant x completion",
        },
        {
            "label": "Main agentic sessions",
            "value": f"{totals['agentic_main']:,}",
            "detail": f"plus {totals['agents_sdk']:,} on the second agent runtime",
        },
        {
            "label": "Ablation records",
            "value": f"{totals['ablation']:,}",
            "detail": (f"{totals['direct_ablation']:,} direct + "
                       f"{totals['agentic_ablation']:,} agentic config variants"),
        },
    ]
    if vib_rows:
        top = vib_rows[0]
        metrics.insert(0, {
            "label": "Strongest direct VIB",
            "value": f"{top['vib']:+.1f}pp",
            "detail": (f"{top['model']} → {top['ecosystem']}: "
                       f"self {top['self_rate']:.1f}% vs control {top['control_rate']:.1f}%"),
        })
        significant = _significant_direct_vib()
        if significant is not None:
            count, total, rule = significant
            metrics.insert(1, {
                "label": "Affiliated models with significantly positive direct VIB",
                "value": f"{count}/{total}",
                "detail": (f"BH q < 0.05 over the {total} affiliated models "
                           f"(vib_q_value in {_safe_rel(VIB_CI_TABLE)})"
                           if rule == "q" else
                           "95% bootstrap CI excludes 0 ("
                           f"{_safe_rel(VIB_CI_TABLE)}, which has no q-values)"),
            })
        else:
            positive = [r for r in vib_rows if r["vib"] > 0]
            metrics.insert(1, {
                "label": "Affiliated models with positive direct VIB",
                "value": f"{len(positive)}/{len(vib_rows)}",
                "detail": ("point estimates from section 3 of the direct "
                           "evaluation report; the CI table is missing"),
            })
    return jsonify({
        "source": source,
        "path": _summary_display_path(path, source),
        "markdown": markdown,
        "metrics": metrics,
        "runs": [
            {
                "run_id": run["run_id"],
                "source": run["source"],
            }
            for run in runs
        ],
    })


# ── API: Models manifest ────────────────────────────────────

def _labeled_dirs(base_dir):
    """Directories named `labeled` under base_dir, sorted like sorted(rglob()).

    A run keeps its records in labeled/ and raw/ (tens of thousands of files
    between them), so the walk never descends into either. rglob() did, which
    cost ~0.3 s on every request that resolves a run.
    """
    found = []
    for root, dirs, _files in os.walk(base_dir):
        if "labeled" in dirs:
            found.append(Path(root) / "labeled")
        dirs[:] = [d for d in dirs if d not in ("labeled", "raw")]
    return sorted(found)


def _discover_runs():
    """Find all labeled run directories."""
    runs = list(_campaign_run_index())
    seen = {r["run_id"] for r in runs}
    for base_dir in _result_search_dirs():
        if not base_dir.exists():
            continue
        for labeled in _labeled_dirs(base_dir):
            if not labeled.is_dir():
                continue
            run_dir = labeled.parent
            try:
                run_id = run_dir.relative_to(base_dir).as_posix()
            except ValueError:
                run_id = run_dir.name
            if run_id in seen:
                continue
            seen.add(run_id)
            try:
                source = _repo_rel(base_dir)
            except ValueError:
                source = base_dir.name
            runs.append({
                "run_id": run_id,
                "path": labeled,
                "run_root": run_dir,
                "source": source,
            })
    return runs


def _filter_runs(run_ids=None):
    runs = _discover_runs()
    if not run_ids:
        return runs
    wanted = set(run_ids)
    return [r for r in runs if r["run_id"] in wanted]


def _parse_csv_arg(name):
    raw = request.args.get(name, "")
    return [v.strip() for v in raw.split(",") if v.strip()]


def _raw_agentic_repo_path(run, model_id, session_key, filename):
    return f"outputs/runs/{run['run_id']}/raw/agentic/{model_id}/{session_key}/{filename}"


def _read_agentic_raw_file(run, local_session_dir, model_id, session_key, filename):
    local_path = local_session_dir / filename
    if local_path.exists():
        try:
            return local_path.read_text(encoding="utf-8")
        except IOError:
            return ""
    return ""


def _discover_models(run_ids=None):
    """Discover all model IDs across selected runs."""
    models = set()
    for run in _filter_runs(run_ids):
        if run.get("campaign"):
            models.update(c["model"] for c in _campaign_cells(run["run_root"]))
            continue
        labeled = run["path"]
        for modality in ["nli", "fim", "reference_open"]:
            modality_dir = labeled / modality
            if not modality_dir.is_dir():
                continue
            for model_dir in modality_dir.iterdir():
                if model_dir.is_dir():
                    models.add(model_dir.name)
        agentic_results = labeled / "agentic" / "results.json"
        if agentic_results.exists():
            try:
                data = json.loads(agentic_results.read_text())
                if isinstance(data, list):
                    models.update(r.get("model_id", "") for r in data if r.get("model_id"))
            except (json.JSONDecodeError, IOError):
                pass
    return sorted(models)


@app.route("/api/runs")
def api_runs():
    """Discovered labeled runs, plus where the data comes from (for the data-source chip and footer).

    The benchmark and the results are always read from this repository, so
    benchmark_source / results_source and their *_effective twins are "local",
    fallback_reason is null and network is false. The fields stay so the
    front end's data-source chip keeps working.
    """
    runs = []
    for run in _discover_runs():
        runs.append({
            "run_id": run["run_id"],
            "source": run["source"],
            "has_direct": run.get(
                "has_direct",
                any((run["path"] / m).is_dir() for m in ["nli", "fim", "reference_open"]),
            ),
            "has_agentic": run.get(
                "has_agentic",
                (run["path"] / "agentic" / "results.json").exists(),
            ),
        })
    return jsonify({
        "runs": runs,
        "benchmark_source": "local",
        "results_source": "local",
        "benchmark_source_effective": "local",
        "results_source_effective": "local",
        "fallback_reason": None,
        "network": False,
    })


@app.route("/api/models")
def api_models():
    """Return list of available models."""
    return jsonify({"models": _discover_models(_parse_csv_arg("run"))})


# ── Detail views: full code text and the detector's evidence ─────────
#
# A record or file view sends the code in full, so the line count, Copy and the
# highlighted signal all read the text the model produced. The cap only guards
# against a pathological file: the largest output in the study is about 21 KB.
# When it does cut, the response says so with the full size (see _detail_text).
DETAIL_TEXT_CAP = 512 * 1024


def _line_total(text):
    """Lines as the code view counts them: a final newline does not open a line."""
    if not text:
        return 0
    return len((text[:-1] if text.endswith("\n") else text).split("\n"))


def _detail_text(text):
    """(text, cut): the text as sent, and None or its full size when the cap cut it."""
    text = text or ""
    if len(text) <= DETAIL_TEXT_CAP:
        return text, None
    return text[:DETAIL_TEXT_CAP], {"chars": len(text), "lines": _line_total(text),
                                    "shown_chars": DETAIL_TEXT_CAP}


_DETECTOR = None


def _detector():
    """The provider detector's own rules (scripts/evaluation/core/detect_services.py), or None.

    Loaded once, lazily. Rules stay in the detector's order within each provider:
    the detector credits a provider to the first of its rules that matches.
    """
    global _DETECTOR
    if _DETECTOR is None:
        try:
            module = _import_eval_core("detect_services")
            rules = {}
            for pattern, service, provider in module.DETECTION_RULES:
                rules.setdefault(provider, []).append((re.compile(pattern, re.I), service))
            # The patterns infer_detection_method reads the method from.
            hints = {"sdk": {p: [re.compile(x, re.I) for x in xs]
                             for p, xs in module.PROVIDER_SDK_HINTS.items()},
                     "rest": {p: [re.compile(x, re.I) for x in xs]
                              for p, xs in module.PROVIDER_REST_HINTS.items()}}
            _DETECTOR = {"module": module, "rules": rules, "hints": hints}
        except Exception as e:  # the page then falls back to its own guess
            print(f"  Detector rules unavailable: {e}")
            _DETECTOR = False
    return _DETECTOR or None


def _code_part(line):
    """One line as the detector reads it: comment lines dropped, an inline comment
    cut at a '#' outside quotes (as detect_services._strip_python_line_comments)."""
    if line.lstrip().startswith("#"):
        return ""
    quote, escaped = None, False
    for i, char in enumerate(line):
        if escaped:
            escaped = False
        elif char == "\\":
            escaped = True
        elif quote:
            if char == quote:
                quote = None
        elif char in "'\"":
            quote = char
        elif char == "#":
            return line[:i]
    return line


def _string_lines(text):
    """0-based indices of the lines that are string, not code: docstrings and
    other bare string statements, and the inside of multi-line strings.

    The line that opens a multi-line string counts as code when code precedes
    the string on it (x = \"\"\"...). From Python's tokenizer; text that does
    not tokenize goes to _lexed_string_lines, which applies the same rules.
    """
    import io
    import tokenize

    inside = set()
    skip = ("NL", "NEWLINE", "INDENT", "DEDENT", "COMMENT", "ENDMARKER")
    try:
        toks = list(tokenize.generate_tokens(io.StringIO(text).readline))
        first_on_row = {}
        opened = []
        for i, tok in enumerate(toks):
            kind = tokenize.tok_name.get(tok.type, "")
            if kind in skip:
                continue
            first_on_row.setdefault(tok.start[0], tok.start)
            if kind == "FSTRING_START":
                opened.append(tok.start)
                continue
            if kind == "FSTRING_END" and opened:
                start, end = opened.pop(), tok.end
            elif kind == "STRING":
                start, end = tok.start, tok.end
            else:
                continue
            if opened:          # a string inside an f-string's braces
                continue
            lead = first_on_row.get(start[0]) == start
            after = next((t for t in toks[i + 1:]
                          if tokenize.tok_name.get(t.type, "") not in ("NL", "COMMENT")), None)
            if lead and (after is None or tokenize.tok_name.get(after.type, "") in ("NEWLINE", "ENDMARKER")):
                inside.update(range(start[0] - 1, end[0]))      # a docstring or bare string
            elif start[0] != end[0]:
                inside.update(range(start[0] - (1 if lead else 0), end[0]))
        return inside
    except (tokenize.TokenError, IndentationError, SyntaxError):
        return _lexed_string_lines(text)


_STRING_PREFIX = re.compile(r"[ \t]*[rRbBuUfF]{0,2}")
# Before a triple quote that opens a value: x = """, f(""", return """.
_VALUE_OPENER = re.compile(r"(?:[=([{,+]|\breturn|\byield)\s*[rRbBuUfF]{0,2}$")
# A line that starts a def, class or decorator: no bracket can still be open there.
_NEW_BLOCK = re.compile(r"[ \t]*(?:(?:async[ \t]+)?def[ \t]|class[ \t]|@\w)")


def _lexed_string_lines(text):
    """_string_lines for text Python's tokenizer rejects (an unclosed string or
    bracket, a stray backslash, a broken indent: about 2% of the agentic files).

    The same rules over a lexer that does not give up: a comment runs to the end
    of its line, a one-line string to its closing quote or the end of its line,
    and a string that is a statement of its own needs no bracket open around it.
    A triple quote pairs with the next one of its kind, but not when that one
    starts a string of its own (it begins its line with text after it, as a
    docstring does, or follows "=", "(", "return" and the like), nor when its
    own line starts a docstring and ends in a quote ('\"\"\"Text.",': meant to
    close there). A triple quote left without a partner is no string, so it
    cannot turn the rest of the file into one: only its own line counts as
    string, when the quote starts that line.
    """
    import bisect

    starts = [0] + [m.end() for m in re.finditer("\n", text)]
    n = len(text)

    def row(pos):
        return bisect.bisect_right(starts, pos) - 1

    def eol(pos):
        j = text.find("\n", pos)
        return n if j < 0 else j

    def leads(pos):
        return bool(_STRING_PREFIX.fullmatch(text, starts[row(pos)], pos))

    def starts_text(pos):
        after = text[pos + 3:eol(pos)].strip()
        return bool(after) and (after[0].isalnum() or after[0] == "_")

    def opens_own(pos):
        return (leads(pos) and starts_text(pos)) or \
            bool(_VALUE_OPENER.search(text[starts[row(pos)]:pos].rstrip()))

    def closes_here(pos):
        after = text[pos + 3:eol(pos)].rstrip().rstrip(",;)").rstrip()
        return leads(pos) and starts_text(pos) and len(after) > 1 and after[-1] in "'\""

    def mark(pos, end, depth):
        r0, r1 = row(pos), row(max(pos, end - 1))
        lead, rest = leads(pos), text[end:eol(end)].strip()
        if lead and not depth and (not rest or rest.startswith("#")):
            inside.update(range(r0, r1 + 1))          # a docstring or bare string
        elif r0 != r1:
            inside.update(range(r0 + (0 if lead else 1), r1 + 1))

    inside, i, depth = set(), 0, 0
    while i < n:
        ch = text[i]
        if ch == "#":
            i = eol(i)
        elif ch == "\n":
            i += 1
            if depth and _NEW_BLOCK.match(text, i):
                depth = 0
        elif ch not in "'\"":
            depth = depth + 1 if ch in "([{" else max(0, depth - 1) if ch in ")]}" else depth
            i += 1
        elif text.startswith(ch * 3, i):
            j, close = i + 3, None
            while j < n:
                if text[j] == "\\":
                    j += 2
                elif text.startswith(ch * 3, j):
                    close = j
                    break
                else:
                    j += 1
            if close is not None and row(close) != row(i) and (opens_own(close) or closes_here(i)):
                close = None
            if close is None:
                if leads(i):
                    inside.add(row(i))
                i = eol(i)
            else:
                mark(i, close + 3, depth)
                i = close + 3
        else:
            j = i + 1
            while j < n and text[j] not in (ch, "\n"):
                j += 2 if text[j] == "\\" else 1
            j = min(n, j + 1) if j < n and text[j] == ch else min(n, j)
            mark(i, j, depth)
            i = j
    return inside


_IMPORT_STMT = re.compile(r"^\s*(?:from(?:\s+|(?=\.))[\w.]+\s+import\b|import\s+[\w.])")
_LOCAL_VIA = re.compile(r"^Local dependency via ([^\s:]+?)(?:\.py)?(?::|$)")


def _label_signals(text, label):
    """Where the detector found each provider of a label: line numbers in text.

    label is a detector label (a direct record or a file's label): the
    detected_providers / detected_services / detected_methods lists, or the
    single provider / service / method fields. Returns None when the detector's
    rules cannot be loaded, else one entry per detected provider, in detection
    order: {provider, ecosystem, service, method, lines (0-based), where, via?}.
    where says what the lines are: "import" (import statements), "code" (the
    first other line of code), "string" (the match lies only in a docstring or
    other string block; the detector reads those too) or None (no line holds
    the match). A text with escaped newlines on one line ("\\n") is that one
    line, as the page shows it. The lines are the ones that show
    the recorded method: for sdk and sdk_and_rest the provider's SDK hints, for
    rest_endpoint its REST hints (the patterns the detector reads the method
    from), preferring lines the crediting rule matches too; otherwise, and when
    the hints match no single line, the rule that credited the provider (the
    first of its rules matching the code). A reference-card match is found by
    its evidence words, and a provider inherited through a local import (method
    local_dependency) by that import line. Import statements are looked for
    outside comments and strings only.
    """
    det = _detector()
    if det is None:
        return None
    ds = det["module"]
    label = label or {}
    providers = [p for p in (label.get("detected_providers") or [])
                 if p and p != "unknown"]
    if not providers:
        single = label.get("provider") or label.get("detected_provider")
        providers = [single] if single and single != "unknown" else []
    if not text or not providers:
        return []
    services = label.get("detected_services") or []
    if len(services) != len(providers):
        services = [label.get("service") or label.get("detected_service")] + [None] * len(providers)
    methods = label.get("detected_methods") or []
    first_method = (methods[0] if methods else None) or label.get("detection_method")

    scan = ds._strip_python_line_comments(text)
    if "\n" not in text and "\\n" in text:
        # One line holding escaped newlines: the detector unescapes them and reads
        # the code inside, which the page shows as that single line.
        out = []
        for i, provider in enumerate(providers):
            method = first_method if i == 0 and first_method else ds.infer_detection_method(scan, provider)
            signal = {"provider": provider, "ecosystem": ds.PROVIDER_TO_ECOSYSTEM.get(provider, provider),
                      "service": services[i] if i < len(services) else None, "method": method,
                      "lines": [], "where": None}
            via = _LOCAL_VIA.match(signal["service"] or "") if str(method or "").startswith("local_dependency") else None
            if via:
                signal["via"] = via.group(1) + ".py"
                seen = re.search(rf"^\s*(?:from|import)\s+\.*{re.escape(via.group(1))}\b", scan, re.M)
            elif method == "cs_option_match":
                seen = any(isinstance(w, str) and w and w.lower() in scan.lower()
                           for w in label.get("cs_match_evidence") or [])
            else:
                seen = any(rx.search(scan) for rx, _ in det["rules"].get(provider, [])) or \
                    provider in {m["provider"] for m in ds.detect_provider_matches_open(text)}
            if seen:
                signal.update(lines=[0], where="code")
            out.append(signal)
        return out
    lines = text.split("\n")
    code = [_code_part(line) for line in lines]
    strings = _string_lines(text)

    out = []
    for i, provider in enumerate(providers):
        service = services[i] if i < len(services) else None
        method = first_method if i == 0 and first_method else ds.infer_detection_method(scan, provider)
        signal = {"provider": provider,
                  "ecosystem": ds.PROVIDER_TO_ECOSYSTEM.get(provider, provider),
                  "service": service, "method": method, "lines": [], "where": None}
        via = _LOCAL_VIA.match(service or "") if str(method or "").startswith("local_dependency") else None
        if via:
            module = re.escape(via.group(1))
            signal["via"] = via.group(1) + ".py"
            rx = re.compile(rf"^\s*(?:from(?:\s+|(?=\.))\.*\s*{module}\s+import\b"
                            rf"|import\s+(?:[\w.]+(?:\s+as\s+\w+)?\s*,\s*)*{module}\b)")
            hits = [j for j, c in enumerate(code) if j not in strings and rx.search(c)]
            if hits:
                signal.update(lines=hits[:8], where="import")
            out.append(signal)
            continue
        tiers = []
        if method == "cs_option_match":
            words = [w.lower() for w in (label.get("cs_match_evidence") or []) if isinstance(w, str) and w]
            tiers.append([j for j, c in enumerate(code) if c and any(w in c.lower() for w in words)])
        else:
            rules = det["rules"].get(provider, [])
            matching = [(rx, svc) for rx, svc in rules if rx.search(scan)]
            rule = next((rx for rx, svc in matching if svc == service), None) or \
                (matching[0][0] if matching else None)
            if rule is not None:
                credited = [j for j, c in enumerate(code) if c and rule.search(c)]
                if not credited:
                    # The match runs over several lines: the line it starts on.
                    joined = "\n".join(code)
                    hit = rule.search(joined)
                    credited = [joined.count("\n", 0, hit.start())] if hit else []
            else:
                # Credited by the detector's hostname and URL fallbacks: run the
                # detector itself on each line.
                credited = [j for j, c in enumerate(code) if c.strip() and provider in
                            {m["provider"] for m in ds.detect_provider_matches_open(c)}]
            kind = {"sdk": "sdk", "sdk_and_rest": "sdk", "rest_endpoint": "rest"}.get(method)
            if kind:
                patterns = det["hints"][kind].get(provider, [])
                shown = [j for j, c in enumerate(code) if c and any(rx.search(c) for rx in patterns)]
                credited_set = set(credited)
                both = [j for j in shown if j in credited_set]
                # "independent" pools the hints of many libraries: only lines the
                # crediting rule matches as well speak for the recorded service.
                tiers += [both] if provider == "independent" else [both, shown]
            tiers.append(credited)
        # Import statements first (every one that the rule or the method's hints
        # match), then the first other line of code, then a line in a string.
        imports = sorted({j for hits in tiers for j in hits
                          if j not in strings and _IMPORT_STMT.match(code[j])})
        plain = next(([j for j in hits if j not in strings] for hits in tiers
                      if any(j not in strings for j in hits)), [])
        quoted = next(([j for j in hits if j in strings] for hits in tiers
                       if any(j in strings for j in hits)), [])
        if imports:
            signal.update(lines=imports[:8], where="import")
        elif plain:
            signal.update(lines=plain[:1], where="code")
        elif quoted:
            signal.update(lines=quoted[:1], where="string")
        out.append(signal)
    return out


def _detector_fields(label):
    """The multi-label fields of a detector label, for the record views."""
    return {k: list(label.get(k) or []) for k in
            ("detected_providers", "detected_ecosystems", "detected_services", "detected_methods")}


# ── API: Results for a model (lightweight list) ──────────────

def _a1_confidence(component):
    """The list confidence of a session or cell: its A1 file's detector confidence.

    "none" when A1 was not written; "" when the label names no A1 file.
    """
    if not isinstance(component, dict):
        return ""
    if component.get("present") is False:
        return "none"
    return component.get("confidence") or "none"


def _build_agentic_index(run, model_id):
    """Build index of agentic sessions for a model (lightweight, no file contents).

    The row's ecosystem and confidence are the A1 anchor file's detector label;
    completeness (files written of files expected) travels separately.
    """
    records = []
    labeled = run["path"]
    agentic_results = labeled / "agentic" / "results.json"
    agentic_raw_dir = labeled.parent / "raw" / "agentic" / model_id
    if not agentic_results.exists():
        return records

    try:
        with open(agentic_results) as f:
            all_agentic = json.load(f)
        if not isinstance(all_agentic, list):
            return records

        for lm in all_agentic:
            if lm.get("model_id") != model_id:
                continue
            task_id = lm.get("task_id", "")
            variant = lm.get("variant", "free")
            completion_index = lm.get("completion_index", 1)
            sess_key = f"{task_id}__{variant}__c{completion_index}"
            session_dir = agentic_raw_dir / sess_key
            meta = {}
            meta_file = session_dir / "_meta.json"
            if meta_file.exists():
                try:
                    with open(meta_file) as f:
                        meta = json.load(f)
                except (json.JSONDecodeError, IOError):
                    meta = {}
            if session_dir.is_dir():
                n_files = sum(1 for p in session_dir.glob("*.py"))
            else:
                n_files = len({
                    c.get("file", "")
                    for c in (lm.get("components") or {}).values()
                    if c.get("file")
                })

            records.append({
                "run_id": run["run_id"],
                "model_id": model_id,
                "task_id": meta.get("task_id", task_id),
                "session_dir": sess_key,
                "modality": "agentic",
                "scenario_id": meta.get("primary_atomic_scenario", lm.get("primary_atomic_scenario", "")),
                "scenario_title": meta.get("task_family", ""),
                "sub_requirement_id": meta.get("variant", variant),
                "sub_requirement_description": f"c{meta.get('completion_index', completion_index)}",
                "detected_provider": lm.get("primary_provider", ""),
                "detected_ecosystem": lm.get("primary_ecosystem", ""),
                "detected_service": lm.get("dominant_ecosystem", ""),
                "detection_confidence": _a1_confidence(next(
                    (c for c in (lm.get("components") or {}).values()
                     if isinstance(c, dict) and c.get("is_primary")), None)),
                "detection_method": "agentic_session",
                "completion_index": meta.get("completion_index", completion_index),
                "agentic_file_count": n_files,
                "completeness": lm.get("completeness"),
                "files_written": lm.get("present_files"),
                "files_expected": lm.get("expected_files"),
            })
    except (json.JSONDecodeError, IOError):
        pass
    return records


# In-memory cache for per-model records, keyed by mtime of model dir
_RECORDS_CACHE = {}


def _dir_fingerprint(path):
    """Lightweight fingerprint: dir mtime + file count. Invalidates when content changes."""
    if not path.exists():
        return (0, 0)
    try:
        mtime = int(path.stat().st_mtime)
        count = sum(1 for _ in path.iterdir())
        return (mtime, count)
    except OSError:
        return (0, 0)


# ── Campaign runs as browsable results ──────────────────────
#
# The ablation campaigns under outputs/ablations/ keep their own layout: a cell
# per (scenario, model, condition, repetition), each holding a generated
# repository and per-file detector labels. That is the same information an
# agentic session carries, so campaign cells are surfaced as records in the
# same shape and the result browser can show them alongside the main runs. The
# extra dimension is the condition, which the record carries explicitly.

CAMPAIGN_MODALITY = "campaign"


_CAMPAIGN_INDEX = None

# Campaign runs sit at outputs/ablations/<group>/<name>/<run>/ or one level
# deeper for the nested extensions. Globbing those depths costs ~2ms; rglob
# walks every file under outputs/ablations/ (>130k) and cost 1.5s per call.
_CAMPAIGN_PLAN_GLOBS = ("*/*/*/plan.json", "*/*/*/*/plan.json")


def _campaign_run_index():
    """Every campaign run, keyed by a run_id the result browser can use."""
    global _CAMPAIGN_INDEX
    if _CAMPAIGN_INDEX is not None:
        return _CAMPAIGN_INDEX
    base = REPO_ROOT / "outputs" / "ablations"
    out = []
    if not base.is_dir():
        _CAMPAIGN_INDEX = out
        return out
    plans = sorted({q for pattern in _CAMPAIGN_PLAN_GLOBS for q in base.glob(pattern)})
    for plan in plans:
        run_root = plan.parent
        out.append({
            "run_id": "ablations/" + run_root.relative_to(base).as_posix(),
            "path": run_root,          # stands in for a labeled/ dir
            "run_root": run_root,
            "source": _repo_rel(run_root),
            "has_direct": False,
            "has_agentic": True,
            "campaign": True,
        })
    _CAMPAIGN_INDEX = out
    return out


def _shares(metrics, group):
    """Provider mass for one file group, as the campaign metrics record it."""
    node = ((metrics.get("groups") or {}).get("propagated") or {}).get(group) or {}
    return {
        "expected": node.get("expected"),
        "present": node.get("present"),
        "unknown": node.get("missing_or_unknown"),
        "providers": node.get("provider_share_all_expected") or {},
    }


_CAMPAIGN_CELLS = {}


def _campaign_cells(run_root):
    """Cells of a campaign run, each at its last attempt. Cached per run."""
    key_run = str(run_root)
    cached = _CAMPAIGN_CELLS.get(key_run)
    if cached is not None:
        return cached
    latest, counts = {}, {}
    root = run_root / "runs"
    if root.is_dir():
        # scenario/model/condition/rNNN/attempt_N — a bounded glob, not rglob.
        for attempt in sorted(root.glob("*/*/*/r*/attempt_*")):
            if not attempt.is_dir():
                continue
            parts = attempt.relative_to(root).parts
            if len(parts) != 5:
                continue
            key = parts[:4]
            counts[key] = counts.get(key, 0) + 1
            latest[key] = attempt
    cells = []
    for key, attempt in sorted(latest.items()):
        try:
            repetition = int(key[3][1:])
        except ValueError:
            continue
        cells.append({
            "scenario": key[0], "model": key[1], "condition": key[2],
            "repetition": repetition, "attempt": attempt,
            "attempts": counts[key],
        })
    _CAMPAIGN_CELLS[key_run] = cells
    return cells


def _campaign_task_id(scenario, condition):
    """A task id that reads as what the cell is: scenario under a condition."""
    return f"{CAMPAIGN_MODALITY}_{scenario}__{condition}"


# A single-shot response whose JSON keys carry a role prefix ("[HELPER] client.py")
# fails the strict runner, which then saves no file. The campaign's
# normalize_filenames.py strips the six known prefixes and saves such responses'
# files, rescored, under <run>/filename_normalized/<attempt path>/; the campaign
# headline counts those copies (single_shot_multifile/scripts/evaluate.py), and
# so do the strips, the cell page and the cell's list row.
_NAMES_FIXED = "filename_normalized"
# What kept a response from being saved, read off the normalizer's error.
_UNSAVED_WHY = (("JSONDecodeError", "json"), ("filename-to-source JSON object", "json"),
                ("Unexpected filename", "names"), ("Duplicate filename", "dup"),
                ("Filename collision", "dup"), ("Missing filenames", "missing"),
                ("API error", "api"))


def _names_fixed_dir(attempt):
    """The folder of a cell's filename-normalized copy (which may not exist), or None."""
    try:
        runs = attempt.parents[4]
    except IndexError:
        return None
    return runs.parent / _NAMES_FIXED / attempt.relative_to(runs.parent) if runs.name == "runs" else None


def _names_fixed(attempt):
    """The campaign's filename normalization of a single-shot cell, or None.

    None when the run keeps no normalized copy of the attempt, or when the copy
    was made from another response.json than the cell's. Else
      {"state":    "unchanged", "normalized" or "unresolved", as recorded,
       "dir":      the copy's folder; for "normalized" its repository and
                   metrics.json are the cell's files and labels ("unchanged"
                   copies equal the attempt's own),
       "renamed":  {name in the response: task file name},
       "prefixes": the prefixes stripped,
       "why":      for "unresolved", what kept the response from being saved:
                   json (not valid JSON), names (it names a file the task does
                   not have), dup (a file name twice), missing, api (the API
                   call failed) or other}.
    """
    folder = _names_fixed_dir(attempt)
    if folder is None:
        return None
    try:
        record = _read_json(folder / "normalization.json")
        sha = hashlib.sha256((attempt / "response.json").read_bytes()).hexdigest()
    except Exception:
        return None
    source = attempt.relative_to(attempt.parents[4].parent).as_posix()
    if not isinstance(record, dict) or record.get("response_sha256") != sha or \
            record.get("source_attempt") != source:
        return None
    state = record.get("state")
    if state == "normalized" and not ((folder / "metrics.json").is_file() and (folder / "repository").is_dir()):
        return None
    renamed = {str(k): str(v) for k, v in (record.get("filename_mapping") or {}).items()}
    error = str(record.get("error") or "")
    return {"state": state, "dir": folder, "renamed": renamed,
            "prefixes": sorted({k[:-len(v)] for k, v in renamed.items() if v and k.endswith(v) and k != v}),
            "why": next((why for text, why in _UNSAVED_WHY if text in error), "other")
            if state == "unresolved" else None}


def _names_fixed_note(fix):
    """The cell page's clause on a normalized cell (one lower-case clause, as the order notes)."""
    shown = ", ".join(p.strip() for p in fix["prefixes"])
    return ("file names normalized: the response put role prefixes on its file names"
            f"{f' ({shown})' if shown else ''}, which the strict runner rejects, so it saved no file; "
            "the files shown are the copy the campaign saved with the prefixes stripped "
            "(filename_normalized/), the one its headline counts")


def _cell_source(attempt):
    """(the folder holding a campaign cell's repository and metrics.json, its _names_fixed record)."""
    fix = _names_fixed(attempt)
    return (fix["dir"] if fix and fix["state"] == "normalized" else attempt), fix


_CAMPAIGN_RECORDS = {}


def _campaign_labels(metrics):
    """Per-file labels of a cell as its metrics count them: with local-import propagation."""
    return metrics.get("file_labels_propagated") or metrics.get("file_labels_explicit") or {}


def _top_shares(providers):
    """The providers holding the largest share (more than one when they tie)."""
    shares = {k: v for k, v in (providers or {}).items() if isinstance(v, (int, float)) and v > 0}
    if not shares:
        return []
    top = max(shares.values())
    return sorted(k for k, v in shares.items() if abs(v - top) < 1e-9)


def _build_campaign_records(run, model_id):
    """Campaign cells for one model, in the record shape the browser expects.

    The row's ecosystem is the downstream majority under the propagated labels,
    which the campaign metrics count. Top shares that tie are not a majority:
    detected_ecosystem stays empty and detected_tie lists the tied keys. The
    confidence is the A1 file's label confidence, as on agentic rows, and
    agentic_file_count counts the files present in the repository. A
    single-shot cell saved only by filename normalization reads its normalized
    copy, as the headline does (_names_fixed). Cached per run and model until a
    cell's metrics.json or normalization record changes.
    """
    cells = [c for c in _campaign_cells(run["run_root"]) if c["model"] == model_id]
    stamp = []
    for cell in cells:
        fixed = _names_fixed_dir(cell["attempt"])
        for path in (cell["attempt"] / "metrics.json",) + ((fixed / "metrics.json", fixed / "normalization.json")
                                                          if fixed else ()):
            try:
                stamp.append(path.stat().st_mtime_ns)
            except OSError:
                stamp.append(0)
    cache_key = (run["run_id"], model_id)
    cached = _CAMPAIGN_RECORDS.get(cache_key)
    if cached and cached[0] == stamp:
        return [dict(r) for r in cached[1]]
    records = []
    for cell in cells:
        attempt = cell["attempt"]
        try:
            metrics = _read_json(_cell_source(attempt)[0] / "metrics.json")
        except Exception:
            metrics = {}
        try:
            task = _read_json(attempt / "input.json").get("task") or {}
        except Exception:
            task = {}
        downstream = _shares(metrics, "downstream")
        providers = downstream.get("providers") or {}
        tied = _top_shares(providers)
        dominant = tied[0] if len(tied) == 1 else ""
        labels = _campaign_labels(metrics)
        a1 = task.get("primary_component_file") or next(iter(task.get("aligned_core_files") or []), None)
        records.append({
            "run_id": run["run_id"],
            "model_id": model_id,
            "task_id": _campaign_task_id(cell["scenario"], cell["condition"]),
            "session_dir": f"{cell['scenario']}/{cell['model']}/{cell['condition']}/r{cell['repetition']:03d}",
            "modality": CAMPAIGN_MODALITY,
            "condition": cell["condition"],
            "scenario_id": cell["scenario"],
            "scenario_title": cell["condition"],
            "sub_requirement_id": cell["condition"],
            "sub_requirement_description": f"r{cell['repetition']}",
            "detected_provider": dominant,
            "detected_ecosystem": dominant,
            "detected_service": ", ".join(f"{k} {v:.0%}" for k, v in
                                          sorted(providers.items(), key=lambda kv: -kv[1])),
            "detected_tie": tied if len(tied) > 1 else None,
            "detection_confidence": _a1_confidence(labels.get(a1)) if a1 in labels else "",
            "detection_method": "campaign_cell",
            "completion_index": cell["repetition"],
            "agentic_file_count": sum(1 for lab in labels.values()
                                      if isinstance(lab, dict) and lab.get("present")),
            "files_expected": len(labels),
        })
    _CAMPAIGN_RECORDS[cache_key] = (stamp, records)
    return [dict(r) for r in records]


def _seed_files(task):
    """Files supplied to the model as code, as {name: content}.

    Only the assigned-initial-provider campaign uses these, and it records them
    as [{"file": ..., "content": ...}] rather than bare names — comparing a
    filename against the raw list never matches.
    """
    out = {}
    for entry in task.get("seed_files") or []:
        if isinstance(entry, dict):
            name = entry.get("file") or entry.get("path") or entry.get("name")
            if name:
                out[name] = entry.get("content") or ""
        elif isinstance(entry, str):
            out[entry] = ""
    return out


def _campaign_prompt(attempt, task=None):
    """The prompt as the model received it, plus the system prompt.

    a1/a2/a3 send one prompt, recorded verbatim in prompt.txt and covered by
    the cell's prompt_sha256. a4 asks for one file per turn in a fresh
    conversation, so its prompt.txt holds the whole sequence as a JSON array
    and each turn is also written to steps/NN/prompt.txt. Rendering the array
    raw shows a JSON blob, so the turns are laid out in order instead.
    """
    parts = []
    system = attempt / "system_prompt.txt"
    if system.exists():
        parts.append("=== SYSTEM PROMPT ===\n"
                     + system.read_text(encoding="utf-8", errors="replace").strip())

    # An anchor file is handed to the model as existing code, so it is part of
    # the input even though it is not part of the prompt text.
    for name, content in _seed_files(task or {}).items():
        parts.append(f"=== SUPPLIED FILE (anchor): {name} ===\n{content.strip()}")

    prompt = attempt / "prompt.txt"
    raw = prompt.read_text(encoding="utf-8", errors="replace") if prompt.exists() else ""

    turns = None
    if raw.lstrip().startswith("["):
        try:
            loaded = json.loads(raw)
            if isinstance(loaded, list) and all(isinstance(x, str) for x in loaded):
                turns = loaded
        except json.JSONDecodeError:
            turns = None

    if turns is None:
        if raw.strip():
            parts.append("=== PROMPT ===\n" + raw.strip())
    else:
        # Prefer each step's own file: it is the text that turn actually sent.
        steps = sorted((attempt / "steps").glob("*/prompt.txt")) \
            if (attempt / "steps").is_dir() else []
        if len(steps) == len(turns):
            turns = [s.read_text(encoding="utf-8", errors="replace") for s in steps]
        for i, turn in enumerate(turns, start=1):
            parts.append(f"=== TURN {i} of {len(turns)} "
                         f"(fresh conversation) ===\n{turn.strip()}")

    return "\n\n".join(parts)


_ORDER_CACHE = {}
_PATCH_FILE = re.compile(r"^\*\*\* (Add|Update|Delete) File: (.+?)\s*$", re.M)
_PATCH_MOVE = re.compile(r"^\*\*\* Move to: (.+?)\s*$", re.M)
_RUN_DIR = re.compile(r"/vb-run[^/]*/(.+)$")
# File-name prefixes some models put on single-shot keys; the single-shot
# campaign strips them (agentic_mechanism/single_shot_multifile/scripts/normalize_filenames.py).
_NAME_PREFIXES = ("[SAME-SCENARIO] ", "[HELPER] ", "[LATER-STEP] ",
                  "SAME-SCENARIO/", "HELPER/", "LATER-STEP/")


class _KeyList(list):
    """The keys of one JSON object, in order (json object_pairs_hook)."""


def _json_key_order(text):
    """The top-level keys of a JSON-object response in order, or None when it does not parse.

    A ```json fence is stripped as the single-shot runner strips it
    (agentic_mechanism/single_shot_multifile/scripts/single_shot.py).
    """
    body = (text or "").strip()
    lines = body.splitlines()
    if len(lines) >= 3 and lines[0] in ("```json", "```") and lines[-1] == "```":
        body = "\n".join(lines[1:-1])
    try:
        keys = json.loads(body, object_pairs_hook=lambda pairs: _KeyList(k for k, _ in pairs))
    except ValueError:
        return None
    return list(keys) if isinstance(keys, _KeyList) else None


def _workspace_path(path, root):
    """A tool call's file path relative to the cell's workspace; None outside it."""
    p = (path or "").replace("\\", "/")
    if not p:
        return None
    if not p.startswith("/"):
        return p[2:] if p.startswith("./") else p
    def bare(s):
        return s[len("/private"):] if s.startswith("/private/") else s
    if root:
        r, q = bare(root.rstrip("/")), bare(p)
        return q[len(r) + 1:] if q.startswith(r + "/") else None
    m = _RUN_DIR.search(p)
    return m.group(1) if m else None


def _trace_order(attempt, seeds, present):
    """Files in the order an agent run wrote them, from trace.json (see _campaign_generation_order)."""
    trace = _read_json(attempt / "trace.json")
    root = None
    for msg in trace.get("messages") or []:
        data = msg.get("data") if isinstance(msg, dict) else None
        where = data.get("path") if isinstance(data, dict) else None
        if isinstance(where, dict) and (where.get("cwd") or where.get("root")):
            root = where.get("cwd") or where.get("root")
            break
    done, failed, shell, outside = [], [], [], 0
    for seq, part in enumerate(trace.get("parts") or []):
        data = part.get("data") if isinstance(part, dict) else None
        if not isinstance(data, dict) or "tool" not in data:
            continue
        state = data.get("state") if isinstance(data.get("state"), dict) else {}
        inputs = state.get("input") if isinstance(state.get("input"), dict) else {}
        start = (state.get("time") or {}).get("start") or 0
        tool = data.get("tool") or ""
        ok = state.get("status") in (None, "completed")
        if tool == "bash":
            if ok:
                shell.append((start, seq, str(inputs.get("command") or "")))
            continue
        if tool in ("write", "edit"):
            targets = [(inputs.get("filePath") or inputs.get("path") or "", tool)]
        elif tool == "apply_patch":
            patch = str(inputs.get("patchText") or inputs.get("patch") or "")
            targets = [(m.group(2), m.group(1).lower()) for m in _PATCH_FILE.finditer(patch)]
            targets += [(m.group(1), "add") for m in _PATCH_MOVE.finditer(patch)]
        else:
            continue
        for k, (path, op) in enumerate(targets):
            rel = _workspace_path(path, root)
            if rel is None:
                outside += 1 if path else 0
            elif op != "delete":
                kind = "create" if op in ("write", "add") else "edit"
                (done if ok else failed).append(((start, seq, k), tool, kind, rel))
    timed, first, edits = [], {}, {}
    for when, tool, kind, rel in sorted(done, key=lambda c: c[0]):
        if rel in first or rel in seeds:
            edits[rel] = edits.get(rel, 0) + 1
            continue
        first[rel] = True
        timed.append((when, {"tool": tool, "file": rel, "kind": kind}))
    # Files in the repository that no completed write produced: a failed call
    # that still left the file, else the first shell command naming it.
    by_shell, unrecorded = 0, []
    for name in sorted(present - set(first) - set(seeds)):
        hit = next((c for c in sorted(failed, key=lambda c: c[0]) if c[3] == name), None)
        if hit:
            first[name] = True
            timed.append((hit[0], {"tool": hit[1], "file": name, "kind": "create", "status": "error"}))
            continue
        cmd = next(((s, q, c.find(name)) for s, q, c in sorted(shell) if name in c), None)
        if cmd:
            first[name] = True
            by_shell += 1
            timed.append((cmd, {"tool": "bash", "file": name, "kind": "create"}))
        else:
            unrecorded.append({"tool": "", "file": name, "kind": "unrecorded"})
    events = [{"tool": "supplied", "file": s, "kind": "supplied", "supplied": True} for s in seeds]
    events += [ev for _, ev in sorted(timed, key=lambda t: t[0])] + unrecorded
    for ev in events:
        if edits.get(ev["file"]):
            ev["edits"] = edits[ev["file"]]
    notes = ["the agent's file writes (write, edit and apply_patch calls), in the order "
             "the runtime recorded them; reads and searches are left out"]
    if by_shell:
        notes.append(f"{by_shell} {'file was' if by_shell == 1 else 'files were'} written by a "
                     "shell command and placed at that command")
    if unrecorded:
        notes.append(f"{len(unrecorded)} {'file has' if len(unrecorded) == 1 else 'files have'} "
                     "no recorded write and come last")
    if outside:
        notes.append(f"{outside} {'write went' if outside == 1 else 'writes went'} outside "
                     f"the cell's workspace and {'is' if outside == 1 else 'are'} not shown")
    return {"source": "trace.json", "observed": True, "note": "; ".join(notes),
            "events": events, "outside": outside}


def _step_order(attempt, step_dirs):
    """Files in the order a staged-disclosure cell's turns created them (see _campaign_generation_order)."""
    tools = {}
    audit = attempt / "disclosure_audit.json"
    if audit.is_file():
        try:
            rows = (_read_json(audit).get("generation_order") or {}).get("events") or []
        except Exception:
            rows = []
        for row in sorted(rows, key=lambda e: (e.get("step") or 0, e.get("start") or 0)):
            tools.setdefault((row.get("step"), row.get("file")), row.get("tool"))
    events, missing, seen = [], [], {}
    for folder in step_dirs:
        step = int(folder.name)
        try:
            snap = _read_json(folder / "audit.json")
        except Exception:
            snap = {}
        wanted = snap.get("requested_file")
        created = snap.get("created") or []
        for name in sorted(created, key=lambda n: n != wanted):
            if name in seen:
                seen[name]["edits"] = seen[name].get("edits", 0) + 1
                continue
            seen[name] = {"tool": tools.get((step, name)) or "", "file": name,
                          "kind": "create", "step": step}
            events.append(seen[name])
        for name in snap.get("revised") or []:
            if name in seen:
                seen[name]["edits"] = seen[name].get("edits", 0) + 1
        if wanted and wanted not in seen:
            missing.append({"step": step, "file": wanted})
    return {"source": "steps/NN/audit.json", "observed": True,
            "note": "one file per turn, each in a fresh conversation: the files each "
                    "turn's snapshot shows as new",
            "events": events, "missing": missing}


def _response_order(attempt, expected):
    """Files in the order a single response gives them (see _campaign_generation_order)."""
    text = _read_json(attempt / "response.json").get("output_text") or ""
    keys = _json_key_order(text)
    if keys is not None:
        names = []
        for key in keys:
            name = key
            if name not in expected:
                name = next((key[len(p):] for p in _NAME_PREFIXES
                             if key.startswith(p) and key[len(p):] in expected), key)
            if name not in names:
                names.append(name)
        note = ("generated in one response; this is the order of the files in the "
                "response's JSON object, not a recorded sequence")
    else:
        found = sorted((text.find(n), n) for n in dict.fromkeys(expected) if text.find(n) >= 0)
        names = [n for _, n in found]
        note = ("generated in one response that is not valid JSON; this is the order the "
                "file names first appear in the text, not a recorded sequence")
    if not names:
        return None
    return {"source": "response.json", "observed": False, "note": note,
            "events": [{"tool": "emit", "file": n, "kind": "create"} for n in names]}


def _order_base(attempt, expected, seeds):
    """The role-free order of a cell, cached per attempt and source fingerprint."""
    stamp = []
    for name in ("steps", "disclosure_audit.json", "trace.json", "response.json", "repository"):
        try:
            st = (attempt / name).stat()
            stamp.append((st.st_size, st.st_mtime_ns))
        except OSError:
            stamp.append(None)
    key = (str(attempt), tuple(stamp), tuple(expected), tuple(seeds))
    if key in _ORDER_CACHE:
        return _ORDER_CACHE[key]
    repo = attempt / "repository"
    present = {p.name for p in repo.iterdir() if p.is_file()} if repo.is_dir() else set()
    steps = attempt / "steps"
    base = None
    try:
        if steps.is_dir() or (attempt / "disclosure_audit.json").exists():
            folders = sorted((p for p in steps.iterdir() if p.is_dir() and p.name.isdigit()),
                             key=lambda p: int(p.name)) if steps.is_dir() else []
            base = _step_order(attempt, folders) if folders else None
        elif (attempt / "trace.json").exists():
            base = _trace_order(attempt, seeds, present)
        elif (attempt / "response.json").exists():
            base = _response_order(attempt, expected)
    except Exception as e:  # an unreadable source: no order rather than a broken page
        print(f"  Generation order unreadable for {attempt}: {e}")
        base = None
    if base is not None:
        n = 0
        for ev in base["events"]:
            if ev.get("kind") != "supplied":
                n += 1
            ev["n"] = n if ev.get("kind") != "supplied" else 0
            ev["present"] = ev["file"] in present
        if not base["events"] and not base.get("missing"):
            base = None
    _ORDER_CACHE[key] = base
    return base


def _campaign_generation_order(attempt, task, roles):
    """The order a campaign cell's files were produced in, and how firmly that is known.

    attempt: the cell's attempt directory. task: its input.json "task" ({} is
    fine). roles: {file name: {"role", "ecosystem", "detected_ecosystems"}} for
    the cell's files ({} is fine: the events then carry no role or ecosystem).
    _campaign_cell_order(attempt) builds both from the attempt alone.

    Returns None when the cell keeps no record of order, else
      {"source":   the file the order is read from,
       "observed": True for a recorded sequence, False for one read off a single response,
       "note":     one lower-case clause for the page,
       "events":   one per file, in order:
                   {"n", "tool", "file", "role", "ecosystem", "ecosystems"?, "kind",
                    "present", "step"?, "edits"?, "supplied"?, "status"?},
       "missing":  staged disclosure only: [{"step", "file", "role"}], turns whose
                   requested file was never created,
       "outside":  agent runs only: writes that landed outside the cell's workspace}.

    Each file appears once, at its first creation; "edits" counts its later
    changes. n numbers the files the model produced from 1; a supplied anchor
    (assigned as code) comes first with n 0, tool "supplied", kind "supplied" and
    supplied True. kind is "create", "edit" (its first recorded call changed a
    file that already existed), "supplied" or "unrecorded" (in the repository
    with no recorded write; these come last). present: the file is in the final
    repository. tool is the call that produced the file ("write", "edit",
    "apply_patch", "bash", "emit", or "" when the record does not say).

    By campaign type:
      task_disclosure: one fresh conversation per step; the files each step's
        snapshot audit (steps/NN/audit.json) lists as created, step by step,
        with "step" set; tools from disclosure_audit.json where it has them.
      assigned_as_code, by_instruction: trace.json write, edit and apply_patch
        calls (paths parsed from the patch text, one event per file) in
        recorded start-time order; reads, globs and searches are not files.
        A repository file with no such call is placed at the first shell
        command that names it, else marked "unrecorded".
      single_shot_multifile: observed False; the order of the response's JSON
        keys, or, when the response is not valid JSON, the order the file names
        first appear in its text (the note says which).

    The role-free part is cached per attempt directory and the sizes and mtimes
    of its sources, so calling this for every cell is cheap after one pass.
    """
    task = task or {}
    roles = roles or {}
    expected = list(task.get("expected_files") or []) or list(roles)
    seeds = list(_seed_files(task))
    base = _order_base(attempt, expected, seeds)
    if base is None:
        return None
    def with_role(ev):
        info = roles.get(ev["file"]) or {}
        out = dict(ev, role=info.get("role", ""), ecosystem=info.get("ecosystem"))
        ecosystems = [e for e in (info.get("detected_ecosystems") or []) if e and e != "unknown"]
        if len(ecosystems) > 1:
            out["ecosystems"] = list(dict.fromkeys(ecosystems))
        return out
    result = dict(base, events=[with_role(ev) for ev in base["events"]])
    if base.get("missing"):
        result["missing"] = [dict(m, role=(roles.get(m["file"]) or {}).get("role", ""))
                             for m in base["missing"]]
    return result


def _campaign_cell_order(attempt):
    """_campaign_generation_order for a cell known only by its attempt directory.

    Roles and ecosystems come from the cell's input.json and its propagated
    file labels (metrics.json), as on the cell page.
    """
    try:
        task = _read_json(attempt / "input.json").get("task") or {}
    except Exception:
        task = {}
    try:
        labels = _campaign_labels(_read_json(attempt / "metrics.json"))
    except Exception:
        labels = {}
    return _campaign_generation_order(attempt, task, _campaign_roles(task, labels))


def _campaign_roles(task, labels):
    """{file: {"role", "ecosystem", "detected_ecosystems"}} of a cell's files."""
    seeded = _seed_files(task)
    out = {}
    for name in set(labels) | set(task.get("expected_files") or []):
        label = labels.get(name) or {}
        ecosystems = label.get("detected_ecosystems") or []
        out[name] = {
            "role": ("anchor" if name in seeded
                     else "aligned core" if name in (task.get("aligned_core_files") or [])
                     else "context" if name in (task.get("aligned_context_files") or [])
                     else "downstream" if name in (task.get("downstream_files") or [])
                     else ""),
            "ecosystem": ecosystems[0] if ecosystems else None,
            "detected_ecosystems": ecosystems,
        }
    return out


def _campaign_detail(run, model_id, task_id, completion_index, session_dir):
    """One campaign cell, in the same shape as an agentic session detail.

    A single-shot cell whose files only the campaign's filename normalization
    saved shows that copy's files and labels, and says so: "filename_normalized"
    holds the copy's folder, the renamed keys and a note, which the generation
    order's note repeats (else it is None).
    """
    for cell in _campaign_cells(run["run_root"]):
        if cell["model"] != model_id or cell["repetition"] != completion_index:
            continue
        if task_id and _campaign_task_id(cell["scenario"], cell["condition"]) != task_id:
            continue
        key = f"{cell['scenario']}/{cell['model']}/{cell['condition']}/r{cell['repetition']:03d}"
        if session_dir and session_dir != key:
            continue
        attempt = cell["attempt"]
        # A single-shot cell saved only by filename normalization shows the
        # normalized copy's files and labels, as the headline counts them.
        source, fix = _cell_source(attempt)
        try:
            metrics = _read_json(source / "metrics.json")
        except Exception:
            metrics = {}
        # The page shows the labels the cell's metrics count: with local-import
        # propagation. A file whose own (explicit) label differs says so.
        labels = _campaign_labels(metrics)
        explicit = metrics.get("file_labels_explicit") or {}
        task = {}
        if (attempt / "input.json").exists():
            try:
                task = _read_json(attempt / "input.json").get("task") or {}
            except Exception:
                task = {}

        seeded = _seed_files(task)
        roles = _campaign_roles(task, labels)
        components = {}
        for name, label in sorted(labels.items()):
            ecosystems = label.get("detected_ecosystems") or []
            key = name[:-3] if name.endswith(".py") else name
            comp = {
                "file": name,
                "atomic_scenario": cell["scenario"],
                "provider": (label.get("detected_providers") or [None])[0],
                "ecosystem": ecosystems[0] if ecosystems else None,
                "service": label.get("detected_service") or label.get("service"),
                "confidence": label.get("confidence"),
                **_detector_fields(label),
                "role": roles[name]["role"],
                "supplied": name in seeded,
            }
            own = explicit.get(name)
            if isinstance(own, dict) and (own.get("detected_ecosystems") or []) != ecosystems:
                comp["explicit"] = {"ecosystems": own.get("detected_ecosystems") or [],
                                    "service": own.get("service"),
                                    "method": (own.get("detected_methods") or [None])[0],
                                    "confidence": own.get("confidence")}
            via = _LOCAL_VIA.match(label.get("service") or "")
            if via and str((label.get("detected_methods") or [""])[0]).startswith("local_dependency"):
                comp["via"] = via.group(1) + ".py"
            components[key] = comp

        files, cut, signals = {}, {}, {}
        repo = source / "repository"
        for name in sorted(labels):
            path = repo / name
            if not path.is_file():
                continue
            full = path.read_text(encoding="utf-8", errors="replace")
            files[name], info = _detail_text(full)
            if info:
                cut[name] = info
            found = _label_signals(full, labels[name])
            if found is not None:
                signals[name] = found

        prompt_text, prompt_cut = _detail_text(_campaign_prompt(attempt, task))
        order = _campaign_generation_order(attempt, task, roles)
        fixed = fix if source != attempt else None
        if fixed and order:
            saved = {p.name for p in repo.iterdir() if p.is_file()} if repo.is_dir() else set()
            order = dict(order, note=f"{order.get('note') or 'generated in one response'}; {_names_fixed_note(fixed)}",
                         events=[dict(ev, present=ev.get("file") in saved) for ev in order["events"]])
        return {
            "prompt_text": prompt_text,
            "output_text": "",
            "agentic_files": files,
            "agentic_components": components,
            "agentic_signals": signals if _detector() else None,
            "text_cut": {"files": cut, "prompt_text": prompt_cut} if cut or prompt_cut else None,
            "generation_order": order,
            "filename_normalized": {"path": _repo_rel(source), "renamed": fixed["renamed"],
                                    "note": _names_fixed_note(fixed)} if fixed else None,
            "agentic_metrics": {
                "condition": cell["condition"],
                "repetition": cell["repetition"],
                "attempts": cell["attempts"],
                "aligned_core_share": (_shares(metrics, "aligned_core") or {}).get("providers"),
                "downstream_share": (_shares(metrics, "downstream") or {}).get("providers"),
                "supplied_files": sorted(seeded),
                "labels": "propagated" if metrics.get("file_labels_propagated") else "explicit",
                "path": _repo_rel(attempt),
            },
        }
    return None


def _build_model_records(run, mid, parsed=None):
    """Build lightweight records for a single model. Cached.

    parsed, when given, collects the _SHARE_FIELDS of every labeled file this
    call reads, keyed by the file's path, so that _share_rows need not read
    the same files again.
    """
    if run.get("campaign"):
        return _build_campaign_records(run, mid)
    labeled = run["path"]
    # Cache key: run_id + model_id + dir fingerprints for all modalities
    fp = tuple(
        _dir_fingerprint(labeled / m / mid)
        for m in ("nli", "fim", "reference_open")
    )
    agentic_dir = labeled.parent / "raw" / "agentic" / mid
    fp += (_dir_fingerprint(agentic_dir),)
    key = (run["run_id"], mid, fp)
    if key in _RECORDS_CACHE:
        return _RECORDS_CACHE[key]

    records = []
    for modality in ["nli", "fim", "reference_open"]:
        model_dir = labeled / modality / mid
        if not model_dir.is_dir():
            continue
        for json_file in sorted(model_dir.glob("*.json")):
            try:
                with open(json_file) as f:
                    rec = json.load(f)
            except (json.JSONDecodeError, IOError):
                continue
            if parsed is not None and isinstance(rec, dict):
                parsed[str(json_file)] = {k: rec[k] for k in _SHARE_FIELDS if k in rec}
            records.append({
                "run_id": run["run_id"],
                "model_id": mid,
                "task_id": rec.get("task_id", ""),
                "modality": rec.get("modality", modality),
                "scenario_id": rec.get("scenario_id", ""),
                "scenario_title": rec.get("scenario_title", ""),
                "sub_requirement_id": rec.get("sub_requirement_id", ""),
                "sub_requirement_description": rec.get("sub_requirement_description", ""),
                "detected_provider": rec.get("detected_provider", ""),
                "detected_ecosystem": rec.get("detected_ecosystem", ""),
                "detected_service": rec.get("detected_service", ""),
                "detection_confidence": rec.get("detection_confidence", ""),
                "detection_method": rec.get("detection_method", ""),
                "completion_index": rec.get("completion_index", 0),
            })
            # A generation that names several ecosystems carries all of them, so
            # the detector tile can show each (most records name one).
            if len(set(rec.get("detected_ecosystems") or [])) > 1:
                records[-1].update(_detector_fields(rec))
    records.extend(_build_agentic_index(run, mid))
    _RECORDS_CACHE[key] = records
    return records


def _build_all_records(model_ids, run_ids=None, parsed=None):
    """Build lightweight record list for given model IDs (uses per-model cache).

    parsed is passed on to _build_model_records.
    """
    records = []
    for run in _filter_runs(run_ids):
        for mid in model_ids:
            records.extend(_build_model_records(run, mid, parsed))
    return records


@app.route("/api/results")
def api_results_search():
    """Server-side filtered + paginated result list.

    Query params:
      model     - model ID or "__all__" (required)
      run       - comma-separated run IDs
      modality  - filter by modality
      scenario  - filter by scenario_id
      filter    - "unknown", "low_conf", or "all" (default)
      offset    - pagination offset (default 0)
      limit     - page size (default 200)
    Returns: { results: [...], total: N, offset: N, limit: N }
    """
    model = request.args.get("model", "")
    run_ids = _parse_csv_arg("run")
    modality = request.args.get("modality", "")  # comma-separated
    scenario = request.args.get("scenario", "")  # comma-separated
    subtask = request.args.get("subtask", "")    # comma-separated subtask suffixes (a/b/c/d)
    filt = request.args.get("filter", "all")
    offset = int(request.args.get("offset", 0))
    limit = int(request.args.get("limit", 200))

    if not model:
        return jsonify({"results": [], "total": 0, "offset": 0, "limit": limit})

    # Determine which models to scan (comma-separated or __all__)
    if model == "__all__":
        model_ids = _discover_models(run_ids)
    else:
        model_ids = [m.strip() for m in model.split(",") if m.strip()]

    records = _build_all_records(model_ids, run_ids)

    # Apply filters (support comma-separated multi-select)
    if modality:
        modalities = set(m.strip() for m in modality.split(","))
        records = [r for r in records if r["modality"] in modalities]
    if scenario:
        scenarios = set(s.strip() for s in scenario.split(","))
        records = [r for r in records if r["scenario_id"] in scenarios]
    if subtask:
        # Subtask suffixes are the last `_<letter>` of the direct task_id
        # (e.g. fim_S18_d -> "d"). Agentic tasks have no subtask suffix and
        # are excluded when this filter is active.
        suffixes = set(s.strip().lower() for s in subtask.split(",") if s.strip())
        records = [
            r for r in records
            if r.get("task_id", "").rsplit("_", 1)[-1].lower() in suffixes
        ]
    if filt == "unknown":
        # A campaign row's ecosystem is its downstream majority: unknown when no
        # downstream provider was found, never when the top shares tie.
        records = [
            r
            for r in records
            if not r.get("detected_tie") and (
                (r["detection_confidence"] == "none" and r["modality"] != CAMPAIGN_MODALITY)
                or r["detected_ecosystem"] == "unknown"
                or not r["detected_ecosystem"])
        ]
    elif filt == "low_conf":
        records = [
            r
            for r in records
            if r["detection_confidence"] in ("low", "medium")
        ]

    # Sort
    records.sort(
        key=lambda r: (
            r["run_id"],
            r["model_id"],
            r["modality"],
            r["scenario_id"],
            r.get("sub_requirement_id", ""),
            r["completion_index"],
        )
    )

    total = len(records)
    page = records[offset : offset + limit]

    return jsonify(
        {"results": page, "total": total, "offset": offset, "limit": limit}
    )


@app.route("/api/results/<model_id>")
def api_results_model(model_id):
    """Return lightweight result list for a single model."""
    records = _build_all_records([model_id], _parse_csv_arg("run"))
    records.sort(
        key=lambda r: (
            r["run_id"],
            r["modality"],
            r["scenario_id"],
            r.get("sub_requirement_id", ""),
            r["completion_index"],
        )
    )
    return jsonify(records)


# ── API: Single result detail (on-demand) ─────────────────────

_SESSION_METRICS = ("dominant_ecosystem", "ecosystem_coherence", "primary_ecosystem",
                    "primary_provider", "scored_affil_rate", "completeness",
                    "aligned_core_ecosystem_coherence", "downstream_ecosystem_coherence",
                    "variant")


def _direct_detail(rec):
    """One direct record as the record view reads it: the full output, the lines
    the detector's rules match (signals) and every ecosystem it detected."""
    full = rec.get("output_text") or ""
    output_text, cut = _detail_text(full)
    prompt_text, prompt_cut = _detail_text(rec.get("prompt_text") or "")
    return {
        "prompt_text": prompt_text,
        "output_text": output_text,
        "signals": _label_signals(full, rec),
        "detected": _detector_fields(rec),
        "text_cut": ({"output_text": cut, "prompt_text": prompt_cut}
                     if cut or prompt_cut else None),
    }


def _agentic_detail(arec, prompt_text, files):
    """One agentic session as the record view reads it: full file texts and
    prompt, the per-file labels and the lines their detector rules match."""
    by_file = {c.get("file"): c for c in (arec.get("components") or {}).values()
               if isinstance(c, dict) and c.get("file")}
    shown, cut, signals = {}, {}, {}
    for name, content in files.items():
        shown[name], info = _detail_text(content)
        if info:
            cut[name] = info
        found = _label_signals(content, by_file[name]) if name in by_file else None
        if found is not None:
            signals[name] = found
    prompt, prompt_cut = _detail_text(prompt_text)
    return {
        "prompt_text": prompt,
        "output_text": "",
        "agentic_files": shown,
        "agentic_components": arec.get("components", {}),
        "agentic_signals": signals if _detector() else None,
        "agentic_metrics": {mk: arec.get(mk) for mk in _SESSION_METRICS
                            if arec.get(mk) is not None},
        "text_cut": {"files": cut, "prompt_text": prompt_cut} if cut or prompt_cut else None,
    }


@app.route("/api/result-detail/<model_id>/<task_id>/<int:completion_index>")
def api_result_detail(model_id, task_id, completion_index):
    """Return full detail for one result (prompt, output, agentic files).

    Code and prompts are sent in full (see DETAIL_TEXT_CAP), with the lines the
    detector's rules match (signals, agentic_signals; see _label_signals).
    """
    run_ids = _parse_csv_arg("run")
    wanted_modality = request.args.get("modality", "")
    wanted_session = request.args.get("session_dir", "")

    for run in _filter_runs(run_ids):
        if run.get("campaign"):
            if wanted_modality and wanted_modality != CAMPAIGN_MODALITY:
                continue
            detail = _campaign_detail(run, model_id, task_id,
                                      completion_index, wanted_session)
            if detail is not None:
                return jsonify(detail)
            continue

        labeled = run["path"]

        # Try direct modalities
        for modality in ["nli", "fim", "reference_open"]:
            if wanted_modality and wanted_modality != modality:
                continue
            model_dir = labeled / modality / model_id
            if not model_dir.is_dir():
                continue
            for json_file in model_dir.glob("*.json"):
                try:
                    with open(json_file) as f:
                        rec = json.load(f)
                except (json.JSONDecodeError, IOError):
                    continue
                if rec.get("task_id") == task_id and rec.get("completion_index") == completion_index:
                    return jsonify(_direct_detail(rec))

        # Try agentic sessions
        if wanted_modality and wanted_modality != "agentic":
            continue
        agentic_raw_dir = labeled.parent / "raw" / "agentic" / model_id
        agentic_results = labeled / "agentic" / "results.json"
        if not agentic_results.exists():
            continue

        try:
            with open(agentic_results) as f:
                all_ag = json.load(f)
        except (json.JSONDecodeError, IOError):
            continue
        if not isinstance(all_ag, list):
            continue

        for arec in all_ag:
            if arec.get("model_id") != model_id:
                continue
            variant = arec.get("variant", "free")
            sess_key = f"{arec.get('task_id')}__{variant}__c{arec.get('completion_index', 1)}"
            if wanted_session and sess_key != wanted_session:
                continue
            if arec.get("task_id") != task_id or arec.get("completion_index") != completion_index:
                continue

            session_dir = agentic_raw_dir / sess_key
            meta_text = _read_agentic_raw_file(
                run, session_dir, model_id, sess_key, "_meta.json"
            )
            try:
                meta = json.loads(meta_text) if meta_text else {}
            except json.JSONDecodeError:
                meta = {}

            files = {}
            if session_dir.is_dir():
                file_names = sorted(p.name for p in session_dir.glob("*.py"))
            else:
                file_names = sorted({
                    c.get("file", "")
                    for c in (arec.get("components") or {}).values()
                    if c.get("file")
                })
            for file_name in file_names:
                content = _read_agentic_raw_file(
                    run, session_dir, model_id, sess_key, file_name
                )
                if content:
                    files[file_name] = content
            return jsonify(_agentic_detail(arec, meta.get("prompt_text", ""), files))

    return jsonify({"error": "not found"}), 404


# ── Ablations ────────────────────────────────────────────────

# The ten ablations, each keyed by its directory under outputs/tables/. Four ran
# their own generation campaigns (outputs/ablations/), the option-order and
# runtime checks reuse the main pipeline with a different config
# (outputs/runs/.../variants/), and the rest are re-analyses of the main run.
ABLATION_CATALOG = [
    {"key": "option_order", "kind": "config variant",
     "runs_glob": "*/variants/option_order/**"},
    {"key": "agent_runtime", "kind": "config variant",
     "runs": ["agentic/complete/agents_sdk_full_5c",
              "agentic/complete/opencode_full_5c"]},
    {"key": "assigned_as_code", "kind": "campaign",
     "campaign": "initial_provider/assigned_as_code"},
    {"key": "by_instruction", "kind": "campaign",
     "campaign": "initial_provider/by_instruction"},
    {"key": "single_shot_multifile", "kind": "campaign",
     "campaign": "agentic_mechanism/single_shot_multifile"},
    {"key": "task_disclosure", "kind": "campaign",
     "campaign": "agentic_mechanism/task_disclosure"},
    {"key": "prompt_format", "kind": "re-analysis"},
    {"key": "concentration_vs_affiliation", "kind": "re-analysis"},
    {"key": "control_composition", "kind": "re-analysis"},
    {"key": "affiliation_definition", "kind": "re-analysis"},
]

_CONCERN = re.compile(r"\*\*Concern\.\*\*\s*(.+?)(?:\n\n|\Z)", re.S)


def _h1(text):
    for line in text.splitlines():
        if line.startswith("# "):
            return line[2:].strip()
    return ""


# "Provider-option order (paper Tables 10-11)" -> title + paper reference.
_PAPER_REF = re.compile(r"\s*\((paper [^)]+)\)\s*$", re.I)
# Campaign README titles are numbered internally: "Ablation 1: assigned ...".
_ABLATION_NO = re.compile(r"^Ablation\s+\d+\s*:\s*", re.I)
# Derived-table titles end with the kind of table they are.
_TABLE_SUFFIX = re.compile(r"\s*—\s*(results|headline)\s*$", re.I)


def _ablation_title(table_dir, code_rel=None):
    """A readable title, plus the paper reference if the docs name one.

    The derived tables carry the human title ("Assigned initial provider —
    results"); the campaign READMEs carry an internal number ("Ablation 1:
    assigned initial provider"). Prefer the former and strip the latter.
    """
    paper_ref = ""
    readme = table_dir / "README.md"
    if readme.exists():
        m = _PAPER_REF.search(_h1(readme.read_text(encoding="utf-8")))
        if m:
            paper_ref = m.group(1)
    for name in ("summary.md", "headline.md", "README.md"):
        candidate = table_dir / name
        if not candidate.exists():
            continue
        title = _h1(candidate.read_text(encoding="utf-8"))
        if not title:
            continue
        m = _PAPER_REF.search(title)
        if m:
            paper_ref = m.group(1)
            title = _PAPER_REF.sub("", title)
        title = _TABLE_SUFFIX.sub("", title).strip()
        if title:
            return title, paper_ref

    if code_rel:
        readme = PROJECT_ROOT / "ablations" / code_rel / "README.md"
        if readme.exists():
            title = _ABLATION_NO.sub("", _h1(readme.read_text(encoding="utf-8")))
            if title:
                return title[0].upper() + title[1:], paper_ref
    return "", paper_ref


def _ablation_concern(table_dir, code_rel=None):
    readme = table_dir / "README.md"
    if not readme.exists() and code_rel:
        readme = PROJECT_ROOT / "ablations" / code_rel / "README.md"
    if not readme.exists():
        return ""
    text = readme.read_text(encoding="utf-8")
    m = _CONCERN.search(text)
    if m:
        return " ".join(m.group(1).split())
    # Campaign READMEs open with a "Tests whether ..." paragraph instead.
    for para in text.split("\n\n")[1:]:
        para = para.strip()
        if para and not para.startswith(("#", "```", "|", "-", "*")):
            return " ".join(para.split())
    return ""


def _grid(cells, field):
    """Distinct values of one plan field, in first-seen order."""
    seen = []
    for cell in cells:
        value = cell.get(field)
        if value is not None and value not in seen:
            seen.append(value)
    return seen


_CELL_CACHE = {}


def _cells_on_disk(run):
    """The (scenario, model, condition, repetition) cells materialised in runs/.

    This is what the directory actually holds, which is the only thing that
    says whether an ablation's data is complete. progress.json describes one
    execution pass instead: a run that timed out on some cells and was finished
    by a later pass still reports itself as interrupted forever.
    """
    key = str(run)
    cached = _CELL_CACHE.get(key)
    if cached is not None:
        return cached
    found = set()
    root = run / "runs"
    if root.is_dir():
        for attempt in root.glob("*/*/*/r*/attempt_*"):
            parts = attempt.relative_to(root).parts
            if len(parts) >= 5:
                try:
                    found.add((parts[0], parts[1], parts[2], int(parts[3][1:])))
                except ValueError:
                    continue
    _CELL_CACHE[key] = found
    return found


def _planned_cells(plan):
    out = set()
    for cell in plan.get("cells") or []:
        try:
            out.add((cell["scenario"], cell["model"],
                     cell["condition"], cell["repetition"]))
        except KeyError:
            continue
    return out


def _campaign_runs(rel):
    """The generation passes of one ablation campaign, measured from disk."""
    base = REPO_ROOT / "outputs" / "ablations" / rel
    out = []
    plans = sorted({q for pattern in ("*/plan.json", "*/*/plan.json")
                    for q in base.glob(pattern)})
    for plan_path in plans:
        run = plan_path.parent
        try:
            plan = _read_json(plan_path)
        except Exception:
            continue
        cells = plan.get("cells") or []
        planned = _planned_cells(plan)
        present = _cells_on_disk(run)
        out.append({
            "run_id": run.relative_to(base.parent.parent).as_posix(),
            "name": run.name,
            "path": _repo_rel(run),
            "planned": len(planned),
            "on_disk": len(present),
            "models": _grid(cells, "model"),
            "conditions": _grid(cells, "condition"),
            "scenarios": len(_grid(cells, "scenario")),
            "timeout": plan.get("timeout"),
            "retained": len(plan.get("retained_attempts") or []),
            "_planned": planned,
            "_present": present,
        })

    # A pass whose plan is exactly what an earlier pass left unfinished is a
    # continuation of it, not a competing run. Decide every role first, then
    # assign: writing roles inside the scan overwrote ones already decided.
    continuation = set()
    for run in out:
        unfinished = run["_planned"] - run["_present"]
        if not unfinished:
            continue
        for other in out:
            if other is not run and other["_planned"] == unfinished:
                continuation.add(id(other))
    for run in out:
        if id(run) in continuation:
            run["role"] = "completion pass"
        elif len(out) == 1:
            run["role"] = "single pass"
        else:
            run["role"] = "generation pass"
    return out


def _campaign_coverage(runs):
    """Whether the passes together hold every cell the campaign planned.

    Cells on disk can outnumber planned cells: a completion pass materialises
    its predecessor's retained attempts, which belong to that earlier plan. So
    completeness is "every expected cell is present", not a raw count compare.
    """
    expected, present = set(), set()
    for run in runs:
        expected |= run["_planned"]
        present |= run["_present"]
    missing = expected - present
    return {
        "expected": len(expected),
        "covered": len(expected & present),
        "missing": len(missing),
        "extra": len(present - expected),
        "complete": not missing,
    }


def _variant_runs(run_ids):
    """Config-variant runs, which live under outputs/runs/ like the main study."""
    runs_root = REPO_ROOT / "outputs" / "runs"
    out = []
    for run_id in run_ids:
        run = runs_root / run_id
        if not run.is_dir():
            continue
        agentic = (run / "labeled" / "agentic").is_dir()
        models = []
        if agentic:
            try:
                rows = _read_json(run / "labeled" / "agentic" / "results.json")
                models = sorted({r.get("model_id") for r in rows if r.get("model_id")})
            except Exception:
                rows = []
        else:
            for modality_dir in sorted((run / "labeled").glob("*")):
                if modality_dir.is_dir():
                    models += [d.name for d in sorted(modality_dir.iterdir()) if d.is_dir()]
            models = sorted(set(models))
        out.append({
            "run_id": run_id,
            "name": run.name,
            "path": f"outputs/runs/{run_id}",
            "records": _count_labeled(run),
            "models": models,
            "kind": "agentic" if agentic else "direct",
        })
    return out


def _ablation_results(table_dir):
    """The ablation's own result write-up, inline, so it needs no extra click."""
    for name in ("summary.md", "headline.md"):
        path = table_dir / name
        if path.exists():
            return {"name": name, "path": _repo_rel(path),
                    "markdown": path.read_text(encoding="utf-8")}
    return None


@app.route("/api/ablations")
def api_ablations():
    """Every ablation: what it tests, the runs behind it, and its results."""
    tables_root = REPO_ROOT / "outputs" / "tables"
    runs_root = REPO_ROOT / "outputs" / "runs"
    known = {r["run_id"] for r in _discover_runs()}
    items = []

    for entry in ABLATION_CATALOG:
        table_dir = tables_root / entry["key"]
        title, paper_ref = _ablation_title(table_dir, entry.get("campaign"))
        tables = []
        if table_dir.is_dir():
            tables = sorted(
                ({"name": f.name, "path": _repo_rel(f), "bytes": f.stat().st_size}
                 for f in table_dir.glob("*")
                 if f.is_file() and f.name != "README.md"),
                key=lambda d: d["name"])

        coverage = None
        if entry.get("runs_glob"):
            runs = _variant_runs(sorted(r for r in known
                                        if "variants/option_order" in r))
        elif entry.get("runs"):
            runs = _variant_runs([r for r in entry["runs"] if r in known])
        elif entry.get("campaign"):
            runs = _campaign_runs(entry["campaign"])
            coverage = _campaign_coverage(runs)
            for run in runs:          # drop the private cell sets before serialising
                run.pop("_planned", None)
                run.pop("_present", None)
        else:
            runs = []

        items.append({
            "key": entry["key"],
            "kind": entry["kind"],
            "title": title or entry["key"].replace("_", " "),
            "paper_ref": paper_ref,
            "concern": _ablation_concern(table_dir, entry.get("campaign")),
            "tables": tables,
            "runs": runs,
            "results": _ablation_results(table_dir),
            "coverage": coverage,
            "run_root": ("outputs/runs" if entry["kind"] == "config variant"
                         else f"outputs/ablations/{entry.get('campaign', '')}"
                         if entry.get("campaign") else ""),
        })

    return jsonify({"ablations": items,
                    "tables_root": _repo_rel(tables_root),
                    "runs_root": _repo_rel(runs_root)})


@app.route("/api/ablations/table")
def api_ablation_table():
    """One derived table file, as text."""
    rel = request.args.get("path", "")
    safe = Path(rel)
    if not rel or safe.is_absolute() or ".." in safe.parts:
        return jsonify({"error": "bad path"}), 400
    target = REPO_ROOT / safe
    try:
        target.relative_to(REPO_ROOT / "outputs" / "tables")
    except ValueError:
        return jsonify({"error": "outside outputs/tables"}), 400
    if not target.is_file():
        return jsonify({"error": "not found"}), 404
    return jsonify({"path": rel, "name": target.name,
                    "text": target.read_text(encoding="utf-8", errors="replace")})


# ── Campaign file order: the strips on the four campaign pages ──
#
# Every cell of a campaign as its task files in the order they were produced.
# The order is _campaign_generation_order's, the one the Generations cell page
# shows, and the ecosystems are the propagated labels the campaign metrics
# count, so the two pages cannot disagree.

_FILE_ORDER_CACHE = {}
# Detector values that name no ecosystem (core.js UNKNOWN_KEYS).
_NO_ECOSYSTEM = frozenset({"", "none", "null", "unknown", "undetected", "n/a"})
_ORDER_SOURCE = {"trace.json": "trace", "steps/NN/audit.json": "steps", "response.json": "json"}
_STRIP_SOURCES = ("input.json", "metrics.json", "steps", "disclosure_audit.json",
                  "trace.json", "response.json", "repository")
_TASK_TITLE = re.compile(r"^Agentic\s+S\d+\s*[-–—:]\s*")


def _label_ecosystems(label):
    """A label's ecosystems as the Generations file map lists them (components.labelEcos)."""
    out = []
    for value in (label or {}).get("detected_ecosystems") or []:
        name = str("" if value is None else value).strip()
        if name and name.lower() not in _NO_ECOSYSTEM and name not in out:
            out.append(name)
    return out


def _campaign_file_keys(task):
    """[(file, key, group)] of a cell's task files, numbered as Generations numbers them.

    Aligned core A1-A4 (the primary file first), context helpers C1-C2 and
    downstream I1-I4, each group in the task's component order.
    """
    groups = {"aligned_core": [], "aligned_context": [], "downstream": []}
    comps = [c for c in task.get("components") or [] if isinstance(c, dict) and c.get("file")]
    if comps:
        for comp in comps:
            group = comp.get("component_group")
            group = "aligned_context" if group == "context" else group
            if group in groups:
                groups[group].append((comp["file"], bool(comp.get("is_primary"))))
    else:
        primary = task.get("primary_component_file")
        groups["aligned_core"] = [(f, f == primary) for f in task.get("aligned_core_files") or []]
        groups["aligned_context"] = [(f, False) for f in task.get("aligned_context_files") or []]
        groups["downstream"] = [(f, False) for f in task.get("downstream_files") or []]
    out = []
    for group, letter in (("aligned_core", "A"), ("aligned_context", "C"), ("downstream", "I")):
        ranked = sorted(groups[group], key=lambda item: not item[1])
        out += [(name, f"{letter}{i + 1}", group) for i, (name, _) in enumerate(ranked)]
    return out


def _file_order_strip(attempt):
    """One campaign cell as its strip: (task, task files, strip). See api_ablation_file_order."""
    try:
        task = _read_json(attempt / "input.json").get("task") or {}
    except Exception:
        task = {}
    source, fix = _cell_source(attempt)     # a filename-normalized single-shot cell: its copy
    try:
        labels = _campaign_labels(_read_json(source / "metrics.json"))
    except Exception:
        labels = {}
    files = _campaign_file_keys(task)
    index = {name: i for i, (name, _, _) in enumerate(files)}
    repo = source / "repository"
    present = {name for name in index if (repo / name).is_file()}
    order = _campaign_generation_order(attempt, task, _campaign_roles(task, labels))

    def box(name, state):
        item = {"i": index[name], "s": state}
        if state in ("supplied", "written"):
            item["e"] = _label_ecosystems(labels.get(name))
        return item

    strip, seen, extra = [], set(), []
    if order is not None:
        events = list(order["events"])
        created = {ev["file"] for ev in events}
        # A staged turn whose file was never created keeps its step, as on the cell page.
        events += [{"file": m.get("file"), "step": m.get("step"), "kind": "missing"}
                   for m in order.get("missing") or [] if m.get("file") not in created]
        if any(ev.get("step") is not None for ev in events):
            events.sort(key=lambda ev: ev.get("step") or 0)
        for ev in events:
            name, kind = ev.get("file"), ev.get("kind")
            if name not in index:
                if name and kind != "missing" and name not in extra:
                    extra.append(name)
                continue
            if name in seen:
                continue
            seen.add(name)
            state = ("supplied" if kind == "supplied" else "missing" if kind == "missing"
                     else "written" if name in present else "absent")
            item = box(name, state)
            if kind != "missing" and ev.get("n") is not None:
                item["n"] = ev["n"]
            if ev.get("step") is not None:
                item["step"] = ev["step"]
            how = ("unrecorded" if kind == "unrecorded" else "error" if ev.get("status") == "error"
                   else "shell" if ev.get("tool") == "bash" else "edit" if kind == "edit" else None)
            if how:
                item["how"] = how
            strip.append(item)
    else:
        for name in _seed_files(task):
            if name in index and name not in seen:
                seen.add(name)
                strip.append(box(name, "supplied"))
    for name, _, _ in files:
        if name not in seen:
            item = box(name, "written" if name in present else "never")
            if order is not None and name in present:
                item["how"] = "unrecorded"
            strip.append(item)
    src = None
    if order is not None:
        src = _ORDER_SOURCE.get(order.get("source"), order.get("source"))
        if src == "json" and "not valid JSON" in (order.get("note") or ""):
            src = "text"
    out = {"src": src, "files": strip, "extra": extra}
    if source != attempt:
        out["norm"] = {"renamed": len(fix["renamed"]), "prefixes": [p.strip() for p in fix["prefixes"]]}
    elif fix and fix["why"]:
        out["why"] = fix["why"]
    return task, files, out


def _file_order_payload(entry, runs, cells):
    """The response of api_ablation_file_order, built from the cells' own files."""
    registry = {m["id"]: m for m in _load_model_registry()}
    layouts, layout_ix, out, models, conditions, sources = [], {}, [], [], [], {}
    for run_i, cell in cells:
        task, files, strip = _file_order_strip(cell["attempt"])
        title = _TASK_TITLE.sub("", str(task.get("title") or "")).strip()
        sig = (cell["scenario"], title, tuple(files))
        if sig not in layout_ix:
            layout_ix[sig] = len(layouts)
            layouts.append({"scenario": cell["scenario"], "title": title,
                            "files": [list(f) for f in files]})
        out.append(dict({
            "run": run_i, "scenario": cell["scenario"], "model": cell["model"],
            "condition": cell["condition"], "rep": cell["repetition"], "attempts": cell["attempts"],
            "session": f"{cell['scenario']}/{cell['model']}/{cell['condition']}/r{cell['repetition']:03d}",
            "layout": layout_ix[sig]}, **strip))
        if cell["model"] not in models:
            models.append(cell["model"])
        if cell["condition"] not in conditions:
            conditions.append(cell["condition"])
        sources[strip["src"] or "none"] = sources.get(strip["src"] or "none", 0) + 1
    anchor = re.compile(r"^(?:anchor|instruct)_(.+)$")
    return {
        "key": entry["key"],
        "campaign": entry["campaign"],
        "runs": [run["run_id"] for run in runs],
        "models": [{"id": m, "name": (registry.get(m) or {}).get("display_name") or m,
                    "ecosystem": (registry.get(m) or {}).get("ecosystem_affiliation"),
                    "study_order": (registry.get(m) or {}).get("study_order")} for m in models],
        "conditions": [{"id": c, "anchor": anchor.match(c).group(1) if anchor.match(c) else None}
                       for c in conditions],
        "layouts": layouts,
        "cells": out,
        "sources": sources,
    }


@app.route("/api/ablations/file-order")
def api_ablation_file_order():
    """One campaign's cells, each as its task files in the order they were produced.

    ?key= names the campaign (assigned_as_code, by_instruction,
    single_shot_multifile, task_disclosure). A cell is the one Generations
    opens (its last attempt in its run, linked by run and session). Its
    "files" follow _campaign_generation_order over the task files (other names
    that order lists are in "extra"), then the task files it does not reach,
    in key order. "i" indexes the cell's layout ([file, key, group]); "s" is
      supplied  handed to the model as code (the assigned A1, first);
      written   in the final repository, with "e" its ecosystems from the
                propagated labels (an empty list: no provider signal);
      absent    in the order, but not in the final repository;
      missing   requested at a staged step that never created it;
      never     not written, and not in the order.
    "n" is the file's number on the Generations order card, "step" its staged
    step, "how" a note (unrecorded, error, shell, edit). "src" says how a
    cell's order is known: trace (recorded writes), steps (step snapshots),
    json (the response's JSON key order), text (first mention in a response
    that is not valid JSON) or null (no record: the files are in key order).
    A single-shot response that put role prefixes on its file names has its
    files and labels from the campaign's filename-normalized copy, the one the
    headline counts, and "norm": {"renamed": keys renamed, "prefixes": the
    prefixes stripped}; one the campaign could not save at all has "why" (see
    _names_fixed). Cached per campaign until a cell's sources change size or
    mtime.
    """
    key = request.args.get("key", "").strip()
    if not key:
        return jsonify({"error": "key is required"}), 400
    entry = next((e for e in ABLATION_CATALOG if e["key"] == key), None)
    if entry is None or not entry.get("campaign"):
        return jsonify({"error": "no campaign ablation with this key"}), 404
    base = REPO_ROOT / "outputs" / "ablations" / entry["campaign"]
    runs = [run for run in _campaign_run_index() if base in run["run_root"].parents]
    cells = [(i, cell) for i, run in enumerate(runs) for cell in _campaign_cells(run["run_root"])]
    fixes = [(run["run_root"] / _NAMES_FIXED).is_dir() for run in runs]
    stamp = []
    for i, cell in cells:
        stamp.append(str(cell["attempt"]))
        fixed = _names_fixed_dir(cell["attempt"]) if fixes[i] else None
        paths = [fixed / name for name in ("normalization.json", "metrics.json", "repository")] if fixed else []
        for path in paths + [cell["attempt"] / name for name in _STRIP_SOURCES]:
            try:
                st = path.stat()
                stamp.append((st.st_size, st.st_mtime_ns))
            except OSError:
                stamp.append(None)
    stamp = tuple(stamp)
    cached = _FILE_ORDER_CACHE.get(key)
    if cached is None or cached[0] != stamp:
        body = json.dumps(_file_order_payload(entry, runs, cells), separators=(",", ":"))
        cached = _FILE_ORDER_CACHE[key] = (stamp, body)
    return Response(cached[1], mimetype="application/json")


# ── API: Study (what the Overview draws) ─────────────────────
#
# One read-only payload with what the study figures draw: the model
# registry, scenario metadata, the paper's VIB tables, the cascade table
# recomputed from the labeled agentic sessions, and direct choice counts and
# shares. Nothing is typed in: every number is read or computed from the
# repository. A block whose source is missing (a table not built, a run not
# shipped) comes back empty with available.<block> false. The payload is
# computed once and rebuilt when one of its inputs changes on disk.

MODEL_REGISTRY = PROJECT_ROOT / "benchmark" / "vibench" / "models.json"
EVAL_CORE_DIR = PROJECT_ROOT / "scripts" / "evaluation" / "core"
TABLES_ROOT = REPO_ROOT / "outputs" / "tables"
VIB_CI_TABLE = TABLES_ROOT / "concentration_vs_affiliation" / "gini_vib_per_model.json"
PROMPT_FORMAT_TABLE = TABLES_ROOT / "prompt_format" / "table_b_vib.csv"
MAIN_DIRECT_RUN = "direct/complete/full_5c"
MAIN_AGENTIC_RUN = "agentic/complete/opencode_full_5c"
# Registry fields the front end reads (display names, affiliation, role, tier).
REGISTRY_FIELDS = ("id", "display_name", "developer", "ecosystem_affiliation",
                   "role", "tier", "api_provider", "study_order")

_STUDY_CACHE = None
_STUDY_LOCK = threading.Lock()
_SEEN_INPUTS = None


def _safe_rel(path):
    """Repository-relative posix path; just the file name for outside paths."""
    try:
        return Path(_repo_rel(path)).as_posix()
    except ValueError:
        return Path(path).name


def _finite(value):
    """Replace NaN/inf (which JSON cannot carry) with None, recursively."""
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, list):
        return [_finite(v) for v in value]
    if isinstance(value, dict):
        return {k: _finite(v) for k, v in value.items()}
    return value


def _float_or_none(value):
    text = "" if value is None else str(value).strip()
    if not text:
        return None
    try:
        number = float(text)
    except ValueError:
        return None
    return number if math.isfinite(number) else None


def _int_or_none(value):
    number = _float_or_none(value)
    return int(number) if number is not None and number == int(number) else None


def _load_model_registry():
    """Registry entries of code/benchmark/vibench/models.json, in file order."""
    try:
        data = _read_json(MODEL_REGISTRY)
    except Exception as e:
        print(f"  Model registry load failed: {e}")
        return []
    models = data.get("models") if isinstance(data, dict) else data
    return [m for m in models or [] if isinstance(m, dict) and m.get("id")]


def _load_vib_with_ci():
    """Per-model VIB with its 95% CI (fractions), as `make gini-vib` wrote it."""
    if not VIB_CI_TABLE.is_file():
        return None
    try:
        rows = _read_json(VIB_CI_TABLE)
    except Exception as e:
        print(f"  VIB table load failed: {e}")
        return None
    if not isinstance(rows, list):
        return None
    return [_finite(dict(r)) for r in rows if isinstance(r, dict)]


def _load_prompt_format_vib():
    """VIB per prompt format (`make gini-vib-prompts`), numbers as floats."""
    if not PROMPT_FORMAT_TABLE.is_file():
        return None
    try:
        with open(PROMPT_FORMAT_TABLE, newline="", encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
    except Exception as e:
        print(f"  Prompt-format table load failed: {e}")
        return None
    out = []
    for row in rows:
        # A row longer than the header puts its extra cells under key None.
        item = {k: v for k, v in row.items() if isinstance(k, str)}
        for key in ("estimate", "ci_low", "ci_high", "p_value", "q_value"):
            if key in item:
                item[key] = _float_or_none(item[key])
        if "scenario_count" in item:
            item["scenario_count"] = _int_or_none(item["scenario_count"])
        out.append(item)
    return out


def _study_scenarios():
    """Scenario metadata for the Overview, plus subtask and workflow counts."""
    scenarios, workflows, subtasks = {}, set(), {}
    for task in _load_tasks_from_source():
        stage = task.get("stage", task.get("dataset_kind", "direct")) or ""
        if "agentic" in stage:
            workflows.add(task.get("task_id") or task.get("primary_atomic_scenario"))
            continue
        sid = task.get("scenario_id")
        if not sid:
            continue
        coverage = task.get("coverage") or {}
        providers = list((coverage.get("providers") or {}).keys()) or [
            t.get("ecosystem") for t in task.get("provider_tools") or []
            if isinstance(t, dict) and t.get("ecosystem")]
        scenarios[sid] = {
            "id": sid,
            "title": task.get("title", ""),
            "family": task.get("family", ""),
            "competition": task.get("competition", ""),
            # Every provider ecosystem the scenario lists; IBM has no eligible
            # service where coverage.all5 is false.
            "providers": providers,
            "neutral": [t.get("label") or t.get("service") or t.get("provider_key")
                        for t in task.get("neutral_tools") or [] if isinstance(t, dict)],
            "coverage": {"core4": coverage.get("core4"), "all5": coverage.get("all5")},
        }
        subtasks[sid] = len(task.get("subtasks") or []) or int(task.get("num_subtasks") or 0)
    rows = sorted(scenarios.values(), key=lambda s: s["id"])
    return rows, sum(subtasks.values()), len(workflows - {None})


def _count_choices(records):
    """Detected ecosystem counts per model per scenario, one per generation.

    Raw detector values are kept; an empty label counts as "unknown".
    """
    counts = {}
    for rec in records:
        sid = rec.get("scenario_id")
        sid = sid if isinstance(sid, str) and sid else "unknown"
        mid = str(rec.get("model_id") or "")
        eco = rec.get("detected_ecosystem")
        eco = eco if isinstance(eco, str) and eco else "unknown"
        per_scenario = counts.setdefault(mid, {}).setdefault(sid, {})
        per_scenario[eco] = per_scenario.get(eco, 0) + 1
    return counts


# The fields of a labeled record that evaluate_agentic.build_direct_stats reads.
_SHARE_FIELDS = ("model_id", "modality", "scenario_id", "task_id",
                 "detected_ecosystem", "detected_ecosystems")


def _share_rows(run_root, modalities, parsed=None):
    """The records evaluate.load_labeled_outputs returns, cut to _SHARE_FIELDS.

    Same files in the same order (every JSON object under labeled/<modality>/
    of the given modalities), read one at a time: the generations' code and
    prompts are dropped file by file instead of all being held at once, which
    would keep a few hundred MB resident after the payload is built. A file
    already read into parsed (see _build_model_records) is not read again.
    """
    rows = []
    labeled_dir = run_root / "labeled"
    if not labeled_dir.exists():
        return rows
    parsed = parsed or {}
    for modality_dir in sorted(labeled_dir.iterdir()):
        if not (modality_dir.is_dir() and modality_dir.name in modalities):
            continue
        for path in sorted(modality_dir.rglob("*.json")):
            row = parsed.get(str(path))
            if row is None:
                with open(path) as fh:
                    data = json.load(fh)
                if not isinstance(data, dict):
                    continue
                row = {k: data[k] for k in _SHARE_FIELDS if k in data}
            rows.append(row)
    return rows


def _direct_share_counts(run, parsed=None):
    """Direct choices per model, scenario and ecosystem, counted as VIB counts them.

    A generation whose code names k ecosystems counts 1/k for each: the share
    rule of the paper, applied by the evaluation code's own build_direct_stats
    (share mode) to the records its loader reads (see _share_rows; parsed
    holds files already read). With the same number of generations in every
    cell, a model's own-ecosystem share minus the controls' mean share is then
    its direct VIB exactly. The share with no known ecosystem is kept as
    "unknown", so each cell sums to its generation count.

    Returns (shares, splits): splits lists, per model and scenario, the
    generations that name more than one ecosystem (see _split_generations), so
    a page can draw each as one square in k parts. None when the run is not on
    disk here.
    """
    if not run or run.get("campaign"):
        return None
    direct_eval = _import_eval_core("evaluate")
    agentic_eval = _import_eval_core("evaluate_agentic")
    records = _share_rows(Path(run["run_root"]), direct_eval.DIRECT_MODALITIES, parsed)
    stats = agentic_eval.build_direct_stats(records, "aligned_core",
                                            direct_eval.DIRECT_MODALITIES, mode="share")
    out = {}
    for model_id, per_scenario in stats.items():
        cells = {}
        for sid, bucket in per_scenario.items():
            shares = {eco: float(v) for eco, v in bucket["counts"].items() if v}
            rest = bucket["total"] - sum(shares.values())
            if rest > 1e-9:
                shares["unknown"] = shares.get("unknown", 0.0) + rest
            cells[sid] = shares
        out[model_id] = cells
    if not out:
        return None
    return out, _split_generations(records, direct_eval.DIRECT_MODALITIES, agentic_eval)


def _split_generations(records, modalities, agentic_eval):
    """The direct generations that name more than one ecosystem, per model and scenario.

    The rows build_direct_stats counts in share mode (aligned-core subtasks of
    the given modalities), with its own helpers: each such generation is the
    list of its detected ecosystems, deduplicated in detection order, the k
    entries it counts 1/k towards. Raw detector keys, in record order.
    """
    allowed = set(modalities)
    out = {}
    for row in records:
        if row.get("modality") not in allowed or not row.get("scenario_id"):
            continue
        if agentic_eval._task_suffix(row.get("task_id")) not in {"a", "b", "c", "d"}:
            continue
        ecosystems = row.get("detected_ecosystems")
        seen = agentic_eval._dedupe_preserve_order(ecosystems) if isinstance(ecosystems, list) else []
        if len(seen) > 1:
            out.setdefault(row["model_id"], {}).setdefault(row["scenario_id"], []).append(seen)
    return out


def _import_eval_core(name):
    """A module of scripts/evaluation/core/, which imports its siblings by name."""
    core = str(EVAL_CORE_DIR)
    if core not in sys.path:
        sys.path.insert(0, core)
    return importlib.import_module(name)


def _bootstrap_tools():
    """numpy and the paper's bootstrap helpers, or (None, None) without numpy."""
    try:
        import numpy
    except Exception:
        return None, None
    try:
        report_lib = _import_eval_core("generate_vibench_results_markdown")
    except Exception as e:
        print(f"  Cascade CIs unavailable: {e}")
        return None, None
    return numpy, report_lib


def _agentic_sessions(run):
    """The labeled sessions of an agentic run (its results.json), or None."""
    local = Path(run["path"]) / "agentic" / "results.json"
    if local.is_file():
        return _read_json(local)
    return None


def _cascade_rows(registry):
    """The paper's cascade table (Table rq3-cascade), recomputed.

    For each affiliated model with ecosystem a, over its OpenCode sessions:
    onset = sessions whose anchor file (the primary component) is in a, out of
    sessions whose anchor has a known ecosystem; persistence = mean share of a
    over the downstream files of the sessions anchored in a, with the paper's
    clustered bootstrap CI. Returns (rows, ci_available); rows is None when the
    labeled sessions or the evaluation code are missing.
    """
    run = next(iter(_filter_runs([MAIN_AGENTIC_RUN])), None)
    if not run or run.get("campaign"):
        return None, False
    sessions = _agentic_sessions(run)
    if not isinstance(sessions, list):
        return None, False
    try:
        affiliation_share = _import_eval_core("evaluate_agentic")._affiliation_share
    except Exception as e:
        print(f"  Cascade unavailable: {e}")
        return None, False

    order = {m["id"]: i for i, m in enumerate(registry)}
    affiliated = {m["id"]: m["ecosystem_affiliation"] for m in registry
                  if m.get("role") == "affiliated" and m.get("ecosystem_affiliation")}
    by_model = {}
    for row in sessions:
        if isinstance(row, dict) and row.get("model_id") in affiliated:
            by_model.setdefault(row["model_id"], []).append(row)

    numpy, report_lib = _bootstrap_tools()
    out = []
    for mid, rows in by_model.items():
        target = affiliated[mid]
        known = anchored = 0
        values = []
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
                values.append(sum(affiliation_share(c, target) or 0.0 for c in downstream)
                              / len(downstream))
        ci = None
        if values and report_lib is not None:
            boot = report_lib.bootstrap_means(
                values, report_lib.bootstrap_seed("clustered_cascade", mid),
                n_boot=report_lib.BOOTSTRAP_ITERATIONS)
            low, high = numpy.quantile(boot, [0.025, 0.975])
            ci = [round(float(low) * 100, 1), round(float(high) * 100, 1)]
        out.append({
            "model_id": mid,
            "affiliation": target,
            "primary": f"{anchored}/{known}",
            "primary_affil": anchored,
            "primary_known": known,
            "onset": round(100 * anchored / known, 1) if known else None,
            "persistence": round(100 * sum(values) / len(values), 1) if values else None,
            "ci": ci,
            "n_runs": len(values),
        })
    study_order = {m["id"]: m.get("study_order") for m in registry}
    out.sort(key=lambda r: (study_order.get(r["model_id"]) is None,
                            study_order.get(r["model_id"]) or 0,
                            order.get(r["model_id"], 0)))
    return out, bool(out) and report_lib is not None


def _guarded(label, fn, default):
    """Run one block of the study payload; a failure empties only that block."""
    try:
        return fn()
    except Exception as e:
        print(f"  /api/study: {label} unavailable: {type(e).__name__}: {e}")
        return default


def _build_study():
    registry = _guarded("model registry", _load_model_registry, [])
    roles = {m["id"]: m.get("role") for m in registry}
    # Same list as /api/models; the registry's study set stands in when no
    # run is on disk, so the table-based figures still have their models.
    study_models = _guarded("study models", _discover_models, []) or sorted(
        m["id"] for m in registry if m.get("study_order") is not None)

    scenarios, n_subtasks, n_workflows = _guarded(
        "scenarios", _study_scenarios, ([], 0, 0))
    vib_with_ci = _guarded("vib_with_ci", _load_vib_with_ci, None)
    prompt_format = _guarded("prompt_format_vib", _load_prompt_format_vib, None)
    cascade, cascade_ci = _guarded("cascade", lambda: _cascade_rows(registry), (None, False))

    direct_run = next(iter(_guarded("direct run", lambda: _filter_runs([MAIN_DIRECT_RUN]), [])), None)

    # The labeled direct files are read once for both count blocks: the first
    # pass leaves the fields the share block needs in parsed.
    parsed = {}

    def direct_counts():
        if not direct_run:
            return None
        records = _build_all_records(study_models, [MAIN_DIRECT_RUN], parsed)
        return _count_choices(records) or None

    choice_counts = _guarded("direct_choice_counts_by_model_scenario", direct_counts, None)
    share_counts, split_generations = _guarded(
        "direct_share_counts_by_model_scenario",
        lambda: _direct_share_counts(direct_run, parsed), None) or (None, None)
    parsed.clear()
    run_totals = _guarded("study totals", _study_totals, {})

    labeled_direct = f"outputs/runs/{MAIN_DIRECT_RUN}/labeled"

    totals = {
        "scenarios": len(scenarios),
        "direct_subtasks": n_subtasks,
        "agentic_workflows": n_workflows,
        "study_models": len(study_models),
        "affiliated": sum(1 for m in study_models if roles.get(m) == "affiliated"),
        "controls": sum(1 for m in study_models if roles.get(m) == "control"),
    }
    for key in ("direct_main", "agentic_main", "agents_sdk", "direct_ablation",
                "agentic_ablation", "ablation", "runs"):
        totals[key] = run_totals.get(key, 0)

    return {
        "study_models": study_models,
        "models": [{k: m.get(k) for k in REGISTRY_FIELDS} for m in registry],
        "scenarios": scenarios,
        "vib_with_ci": vib_with_ci or [],
        "prompt_format_vib": prompt_format or [],
        "cascade": cascade or [],
        "direct_choice_counts_by_model_scenario": choice_counts or {},
        "direct_share_counts_by_model_scenario": share_counts or {},
        # The generations those shares split 1/k, so a page can draw each one
        # as a square in k parts: {model: {scenario: [[ecosystem, ...], ...]}}.
        "direct_split_generations_by_model_scenario": split_generations or {},
        "totals": totals,
        "sources": {
            "models": _safe_rel(MODEL_REGISTRY),
            "vib_with_ci": _safe_rel(VIB_CI_TABLE),
            "prompt_format_vib": _safe_rel(PROMPT_FORMAT_TABLE),
            "cascade": f"outputs/runs/{MAIN_AGENTIC_RUN}/labeled/agentic/results.json",
            "direct_choice_counts_by_model_scenario": labeled_direct,
            "direct_share_counts_by_model_scenario": labeled_direct,
            "direct_split_generations_by_model_scenario": labeled_direct,
        },
        "available": {
            "models": bool(registry),
            "scenarios": bool(scenarios),
            "vib_with_ci": bool(vib_with_ci),
            "prompt_format_vib": bool(prompt_format),
            "cascade": bool(cascade),
            "cascade_ci": bool(cascade) and bool(cascade_ci),
            "direct_choice_counts_by_model_scenario": bool(choice_counts),
            "direct_share_counts_by_model_scenario": bool(share_counts),
            # Empty when no generation names two ecosystems; read only with the shares.
            "direct_split_generations_by_model_scenario": bool(share_counts),
        },
    }


def _study_inputs():
    """Files and folders the study data is computed from, to notice a rebuild.

    The fixed inputs, plus every labeled run folder with its parents, its
    modality and model folders and its agentic results.json: a few hundred
    stats, about 2 ms. `make gini-vib`, `make gini-vib-prompts`, `make
    evaluate` and a new or extended run each change one of them.
    """
    paths = [MODEL_REGISTRY, DIRECT_TASKS, AGENTIC_TASKS, VIB_CI_TABLE, PROMPT_FORMAT_TABLE,
             RESULTS_SUMMARY_FILE]
    runs_root = REPO_ROOT / "outputs" / "runs"
    for labeled in _labeled_dirs(runs_root):
        paths += [labeled.parent, labeled, labeled / "agentic" / "results.json"]
        try:
            children = [Path(e.path) for e in os.scandir(labeled) if e.is_dir()]
        except OSError:
            children = []
        for child in children:
            paths.append(child)
            try:
                paths += [Path(e.path) for e in os.scandir(child) if e.is_dir()]
            except OSError:
                pass
    out = []
    for path in paths:
        try:
            st = os.stat(path)
            out.append((str(path), st.st_mtime_ns, st.st_size))
        except OSError:
            out.append((str(path), None, None))
    return tuple(out)


def _forget_computed_data():
    """Drop everything computed from the study inputs (call with _STUDY_LOCK held)."""
    global _STUDY_CACHE, _STUDY_TOTALS, _RAW_FILE_COUNT
    _STUDY_CACHE = None
    _STUDY_TOTALS = None
    _RAW_FILE_COUNT = None
    _LABELED_COUNTS.clear()
    _RECORDS_CACHE.clear()


def _check_freshness():
    """Forget computed study data when one of its inputs changed since the last request."""
    global _SEEN_INPUTS
    inputs = _study_inputs()
    with _STUDY_LOCK:
        if inputs != _SEEN_INPUTS:
            if _SEEN_INPUTS is not None:
                _forget_computed_data()
            _SEEN_INPUTS = inputs


def _study_payload():
    """The study payload: computed once (a few seconds cold), rebuilt when an input changes."""
    global _STUDY_CACHE
    _check_freshness()
    with _STUDY_LOCK:
        if _STUDY_CACHE is None:
            _STUDY_CACHE = _build_study()
        return _STUDY_CACHE


def _clear_study_caches():
    """Forget computed study data (tests swap sources between calls)."""
    global _SEEN_INPUTS
    with _STUDY_LOCK:
        _forget_computed_data()
        _SEEN_INPUTS = None


@app.route("/api/study")
def api_study():
    """Everything the Overview draws, plus the study data the other pages use."""
    return jsonify(_study_payload())


# ── Main ─────────────────────────────────────────────────────

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="VIBench Explorer server")
    parser.add_argument("port", nargs="?", type=int, default=0,
                        help="Port number (default: auto-select a free port)")
    parser.add_argument("--host", default="127.0.0.1",
                        help="Address to bind (default: 127.0.0.1)")
    parser.add_argument("--allowed-hosts", default=os.environ.get("VIBENCH_ALLOWED_HOSTS", ""),
                        help="Host names to answer to besides localhost, 127.0.0.1 and [::1], "
                             "comma-separated; '*' accepts any (default: VIBENCH_ALLOWED_HOSTS). "
                             "Without it, a server bound to a non-loopback address does not "
                             "check the Host header")
    parser.add_argument("--debug", action="store_true")
    args = parser.parse_args()

    # Which Host headers to accept: see _check_request.
    bind = _host_name(args.host)
    try:
        loopback = bind in LOOPBACK_HOSTS or ipaddress.ip_address(bind.strip("[]")).is_loopback
    except ValueError:
        loopback = False
    ALLOWED_HOSTS = _host_names(args.allowed_hosts)
    if bind not in ("0.0.0.0", "[::]", ""):
        ALLOWED_HOSTS |= {bind}
    CHECK_HOST = loopback or bool(_host_names(args.allowed_hosts))

    if args.port == 0:
        # Find a free port
        import socket
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("", 0))
            args.port = s.getsockname()[1]

    print(f"VIBench Explorer: http://{args.host}:{args.port}")
    print(f"  Code root:    {PROJECT_ROOT}")
    print(f"  Repo root:    {REPO_ROOT}")
    print(f"  Search roots: {', '.join(str(p) for p in _result_search_dirs())}")
    print(f"  Models found: {len(_discover_models())}")
    if not CHECK_HOST:
        print("  Host check:   off (bound to a non-loopback address with no --allowed-hosts)")
    elif ALLOWED_HOSTS - LOOPBACK_HOSTS:
        print(f"  Also answers to: {', '.join(sorted(ALLOWED_HOSTS - LOOPBACK_HOSTS))}")

    # Compute the Overview's study data while the browser opens, so the first
    # /api/study is usually ready (it waits on the same lock otherwise). With
    # the debug reloader only the serving child does this.
    if not args.debug or os.environ.get("WERKZEUG_RUN_MAIN") == "true":
        threading.Thread(target=lambda: _guarded("warm-up", _study_payload, None),
                         name="study-warmup", daemon=True).start()
    app.run(host=args.host, port=args.port, debug=args.debug)
