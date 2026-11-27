# Analysis snapshots

Recorded analysis results from when the campaigns finished. Each carries its own
`script_sha256` and hashes of the labels it read, so the result tables can be
rebuilt without re-running 1.5 GB of campaigns.

Kept byte-for-byte as recorded. They predate the current directory names, so
they still key campaigns as `ablation_2` / `ablation_3`;
`make_summaries.py` translates between those keys and the directory names.

## Read by the generators

| Snapshot | Feeds |
|---|---|
| `a1_a3_retry_snapshot_20260921_finished/bootstrap_results.json` | the anchor-retention tables for both initial-provider campaigns |
| `a1_a3_retry_snapshot_20260921_finished/results.json` (`aggregates`) and `conditional_departures.json` | `by_anchor.{json,md}` of both initial-provider campaigns: downstream shares per model and anchor, and the own-ecosystem share among departures from a competing anchor |
| `20260919_full_a2_a3/results.json` | the single-shot multi-file table, and the original agentic NLI column of `task_disclosure/original_agentic_reference.{json,md}` |
| `20260920_a4_20s_finished_snapshot/results.json` | the full-versus-staged disclosure table |

Rebuild the tables with `python ablations/snapshots/make_summaries.py` from
`code/`. It rounds half-up from the exact ratios the snapshot floats stand for,
so an exact tie such as 201/4 = 50.25 (stored as 50.24999999999999) prints as
50.3. `make_paper_summaries.py` reads the derived tables that ship beside the
analyses rather than these snapshots.

## Confidence intervals

The intervals are the ones the snapshots record. `check_bootstrap.py` states
each one's design, seed and random-number stream, redraws all of them from the
per-run rows in the same snapshots, and checks that every mean and endpoint is
identical (1,334 values with numpy 2.5.4; it needs numpy):

```bash
python ablations/snapshots/check_bootstrap.py
```

In short: the initial-provider campaigns use a paired scenario-cluster
bootstrap, one `default_rng(20260921).integers(0, 20, (10000, 20))` index
matrix over S01–S20 shared by every statistic; the single-shot campaign
resamples runs (within each scenario for scenario-balanced shares, over eligible
runs for persistence) with a per-estimate seed taken from the sha256 of the
rows' keys; the task-disclosure campaign resamples runs with a fresh
`default_rng(42)` per estimate (`default_rng(43)` for the full-minus-staged
contrast). All use 10,000 replicates and percentile 95% intervals.

## Kept as evidence, not read by the generators

| Snapshot | What it records |
|---|---|
| `20260920_a4_trace_audit/` | per-run trace audit over the fixed 580-run snapshot, first attempts only — the basis for the claim that generation order was verified |
| `a4_latest_trace_recheck_20260920T204543Z/` | a later re-check of the same audit, with an `anomalies` list |
| `20260920_final_ablations/` | closing audit across ablations 1 and 4, with the script that produced it |
| `20260920_combined_evidence/` | per-model selection contrasts and matched-comparator strata |
| `20260918_temporal_persistence/` | label and database manifests with run audit and statistics |

These are not inputs to any shipped table. They are the computed records behind
the campaign results (the paper does not report the campaigns), so they are kept
rather than regenerated — the campaigns they summarise are paid runs.
