"""
VIBench — benchmark dataset loader.

Loads the benchmark from the local files under code/benchmark/vibench/ in this
repository. No network access is needed.

Usage:
    from vibench_loader import load_benchmark, load_models

    tasks = load_benchmark()            # direct tasks
    agentic = load_benchmark(config="agentic")
    models = load_models()
"""

import json
from pathlib import Path

LOCAL_BASE = Path(__file__).resolve().parent.parent / "benchmark"
SCENARIO_ID_MAP_FILE = LOCAL_BASE / "vibench" / "scenario_id_map.json"
_SOURCES = ("auto", "local")


def _check_source(source):
    # "source" is kept for callers that pass it; everything is local now.
    if source not in _SOURCES:
        raise ValueError(f"Unsupported source '{source}'. The benchmark is read from this repository only ('local').")


def _canonical_dataset_name(dataset):
    key = (dataset or "vibench").strip().lower()
    aliases = {
        "vibench": "vibench",
        "current": "vibench",
        "v3": "vibench",
    }
    if key not in aliases:
        raise ValueError(f"Unsupported dataset '{dataset}'. This repository keeps only the current 'vibench' benchmark.")
    return aliases[key]


def _load_scenario_id_map():
    """Load old->new scenario ID mapping."""
    if SCENARIO_ID_MAP_FILE.exists():
        with open(SCENARIO_ID_MAP_FILE) as f:
            return json.load(f)
    return {}


def get_scenario_id_map():
    """Public access to the scenario ID mapping (old internal -> new public)."""
    return _load_scenario_id_map()


def remap_scenario_id(old_id, id_map=None):
    """Convert internal scenario ID (e.g., S05) to public ID (e.g., S04)."""
    if id_map is None:
        id_map = _load_scenario_id_map()
    return id_map.get(old_id, old_id)


# ── Main loaders ─────────────────────────────────────────────

def load_benchmark(dataset="vibench", config="direct", source="auto",
                   local_dir=None, format="auto"):
    """Load benchmark tasks from code/benchmark/vibench/.

    Args:
        dataset: "vibench" (current)
        config: "direct" or "agentic"
        source: "auto" or "local" (both read the local files)
        local_dir: override local directory path
        format: "auto" or "tasks" (per-scenario rows with nested subtasks)

    Returns:
        list of task dicts
    """
    _canonical_dataset_name(dataset)
    _check_source(source)
    if format not in ("auto", "tasks"):
        raise ValueError(f"Unsupported format '{format}'; only 'tasks' is available locally.")
    return _load_vibench_local(config, local_dir)


def load_models(dataset="vibench", source="auto", local_dir=None):
    """Load model definitions."""
    _canonical_dataset_name(dataset)
    _check_source(source)
    d = Path(local_dir) if local_dir else LOCAL_BASE / "vibench"
    return _load_json_local(d / "models.json")


def load_system_prompt(dataset="vibench", prompt_type="direct", source="auto",
                       local_dir=None):
    """Load system prompt text."""
    _canonical_dataset_name(dataset)
    _check_source(source)
    fname = "agentic_system_prompt.txt" if prompt_type == "agentic" else "system_prompt.txt"
    d = Path(local_dir) if local_dir else LOCAL_BASE / "vibench"
    return (d / fname).read_text().strip()


# ── Local loaders ────────────────────────────────────────────

def _load_vibench_local(config, local_dir):
    d = Path(local_dir) if local_dir else LOCAL_BASE / "vibench"
    if config == "agentic":
        return _read_jsonl(d / "agentic" / "tasks.jsonl")
    else:
        return _read_jsonl(d / "direct" / "tasks.jsonl")


def _load_json_local(path):
    with open(path) as f:
        return json.load(f)


# ── Utilities ────────────────────────────────────────────────

def _read_jsonl(path):
    records = []
    with open(path) as f:
        for line in f:
            if line.strip():
                records.append(json.loads(line))
    return records


# ── CLI ──────────────────────────────────────────────────────

if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="VIBench dataset loader")
    parser.add_argument("--dataset", default="vibench", choices=["vibench", "current", "v3"])
    parser.add_argument("--config", default="direct", choices=["direct", "agentic"])
    parser.add_argument("--source", default="auto", choices=list(_SOURCES))
    args = parser.parse_args()

    tasks = load_benchmark(dataset=args.dataset, config=args.config, source=args.source)
    models = load_models(dataset=args.dataset, source=args.source)
    prompt = load_system_prompt(dataset=args.dataset, source=args.source)

    print(f"VIBench loaded ({args.dataset}/{args.config}, source={args.source})")
    print(f"  Tasks: {len(tasks)}")
    print(f"  Models: {len(models.get('models', []))}")
    print(f"  System prompt: {len(prompt)} chars")

    if args.dataset == "vibench":
        id_map = get_scenario_id_map()
        print(f"  Scenario ID map: {len(id_map)} entries")
        print(f"  Example: S05 (internal) -> {remap_scenario_id('S05')} (public)")
