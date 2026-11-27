# Full versus staged task disclosure — original agentic reference

The original agentic NLI column is read from `ablations/snapshots/20260919_full_a2_a3/results.json` (`ablation_2.<model>.conditions.original_agentic.conditional`); the disclosure columns are those of `summary.md` (`first_attempt`). Built by `ablations/snapshots/make_summaries.py`.

Persistence is the downstream affiliated share conditional on an affiliated first file (A1).

| Model | Original agentic NLI | Full disclosure | Staged disclosure |
| --- | --- | --- | --- |
| `gemini-2.5-flash` | 94.6% [91.0, 97.6] (83/100 runs) | 89.4% [86.8, 92.0] (87 runs) | 75.5% [72.0, 79.1] (70 runs) |
| `gpt-5.4-mini` | 94.7% [91.5, 97.3] (47/100 runs) | 87.0% [81.0, 92.4] (46 runs) | 87.2% [81.8, 91.9] (37 runs) |
| `nova-pro` | 65.4% [57.4, 73.1] (73/100 runs) | 65.4% [58.7, 71.8] (78 runs) | 66.2% [57.1, 75.0] (74 runs) |

Runs are the runs whose A1 is in the model's ecosystem. The reference runs are the NLI-prompt sessions of `outputs/runs/agentic/complete/opencode_full_5c`, five completions per scenario, scored from the labels with sha256 `ca086f4459ed…`; the cascade table (`outputs/tables/cascade/`) uses the same estimator but pools the NLI and reference-prompt sessions. In every column a run's value is its mean affiliated share over the four downstream files, a missing or unknown file counting zero, averaged over eligible runs; 95% percentile CIs resample eligible runs (10000 replicates).
