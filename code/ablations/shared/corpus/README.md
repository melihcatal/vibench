# Revised corpus (ablation input)

The VIBench corpus as revised after the main runs. It is **not** the benchmark:
the benchmark is `code/benchmark/vibench/` (the corpus the main runs used). The
September 2026 ablation input builders read these files, and the 2026-05-08
documentation archive was built for them.

| File | Rows | Same layout as |
|---|---:|---|
| `direct.jsonl` | 20 | `code/benchmark/vibench/direct/tasks.jsonl` |
| `agentic.jsonl` | 20 | `code/benchmark/vibench/agentic/tasks.jsonl` |
| `vibench.jsonl` | 40 | `code/benchmark/vibench/vibench.jsonl` |

`code/scripts/benchmark/build_vibench.py` writes them, and
[`code/benchmark/vibench/README.md`](../../../benchmark/vibench/README.md#as-run-and-revised-corpus)
lists how they differ from the benchmark.
