# Cascade lock-in (paper Tables 7 and 8)

**What.** Whether an affiliated ecosystem chosen in the anchor file A1 persists into the four downstream files I1–I4, which are conceptually decoupled from it. Computed from the labeled sessions of the main OpenCode run (`agentic/complete/opencode_full_5c`).

- **Onset** (Primary runs, Primary rate): sessions whose A1 is in the model's ecosystem, out of the sessions whose A1 is present with a known ecosystem.
- **Persistence** (Cascade): over the sessions anchored in the model's ecosystem, the mean of each session's mean affiliated share in I1–I4; a file naming k ecosystems counts 1/k towards each. Every eligible session has 4 downstream files, so this is also the mean over files.

**Inference.** A run-clustered bootstrap: each eligible session is one unit, 10,000 replicates, seed `bootstrap_seed("clustered_cascade", model_id)`. The CI is the percentile 95% interval. The p-value is the two-sided empirical bootstrap p-value against zero persistence, from the same replicates; q-values are Benjamini–Hochberg over the 7 models; an asterisk marks q < 0.05.

**Same numbers as the explorer.** The estimator, the eligibility rules and the seeds are those of `code/explorer/server.py` (`_cascade_rows`), which draws the Overview's cascade figure, so onsets, persistences and CIs agree exactly. The explorer does not show p or q.

## Result

| Model | Primary runs | Onset (%) | Persistence (%) | 95% CI | p | q |
| --- | --- | --- | --- | --- | --- | --- |
| Gemini 2.5 Flash | 149/197 | 75.6 | 90.3* | [87.1, 93.1] | 0.0002 | 0.0002 |
| Gemini 2.5 Pro | 102/195 | 52.3 | 51.2* | [44.1, 58.3] | 0.0002 | 0.0002 |
| GPT-5.4 Mini | 81/198 | 40.9 | 79.3* | [73.8, 84.6] | 0.0002 | 0.0002 |
| GPT-5.4 | 54/198 | 27.3 | 58.8* | [50.5, 67.6] | 0.0002 | 0.0002 |
| Nova Pro | 109/193 | 56.5 | 66.1* | [59.2, 72.6] | 0.0002 | 0.0002 |
| Qwen 3.6 Plus | 9/198 | 4.5 | 77.8* | [44.4, 100.0] | 0.0002 | 0.0002 |
| Granite 4.0 H Small | 7/162 | 4.3 | 14.3* | [3.6, 28.6] | 0.0356 | 0.0356 |

## Reading the p-values

Persistence cannot be negative, so the test against zero only asks how often a replicate has no affiliated downstream mass at all. That is essentially never for the models with many eligible runs (p is then the smallest value the replicates allow, 2/(10,000 + 1)). For a model with few eligible runs it is a Monte Carlo estimate:

- Granite 4.0 H Small: 4 of its 7 eligible runs have zero persistence, so a replicate is zero with probability (4/7)^7 and the p-value estimates 2 × (4/7)^7 = 0.0398; 10,000 replicates give 0.0356.

Interval bounds can move with the seed as well: with few eligible runs the replicate means take few distinct values, so a percentile that falls between two of them can land on either.

## Table 8

`s20_cascade.tex` lists the detected ecosystem of every file in one run: scenario S20, the agentic NLI prompt, completion 4, for `nova-pro`, `deepseek-v3.2`, `grok-4-1-fast-reasoning`. Within each group the anchor file comes first, then the files by name. The script stops if the run no longer shows what the caption states (AWS throughout the aligned core for all three models, AWS in all four downstream files for Nova Pro, a switch downstream for both controls).

## Files

- `rq3_cascade.tex`: Table 7.
- `s20_cascade.tex`: Table 8.
- `cascade.csv`: the Table 7 rows, unrounded (fractions, not percentages).
- `cascade.json`: the same rows with their printed cells, the inference settings and the Table 8 example.

## Rebuild

From `code/`, with `make cascade-table` or:

```bash
python scripts/evaluation/tables/generate_cascade_table.py
```

`--output-dir DIR` writes the files elsewhere, for example to compare a rebuild with these.
