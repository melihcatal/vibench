# Benchmark Utilities

- [`build_vibench.py`](build_vibench.py): build the direct and agentic datasets. It writes the
  as-run corpus (`direct/tasks.jsonl`, `agentic/tasks.jsonl`, `vibench.jsonl`, the benchmark of
  record), the revised corpus the ablations use (`code/ablations/shared/corpus/`), and the evidence index of the
  revised corpus.
- [`validate_vibench_alignment.py`](validate_vibench_alignment.py): validate dataset, evidence, explorer snapshot, and labeled output coverage. It also checks that the direct records carry the coverage, notes and options of `direct/tasks.jsonl`, and that the revised corpus differs only in provider cards, coverage and eligibility.
- [`check_snapshot_quality.py`](check_snapshot_quality.py): rate each saved documentation snapshot by the text a reader sees offline (scripts and remote stylesheets blocked). Reads the saved files only; nothing is fetched.
- [`snapshot_provider_docs.py`](snapshot_provider_docs.py), [`check_provider_urls.py`](check_provider_urls.py): re-fetch the documentation archive and probe the live URLs (network; `make snapshots`).
