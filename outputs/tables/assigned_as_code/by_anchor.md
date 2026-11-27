# Assigned initial provider — shares by anchor

Derived from `ablations/snapshots/a1_a3_retry_snapshot_20260921_finished/results.json` (`aggregates`) and `ablations/snapshots/a1_a3_retry_snapshot_20260921_finished/conditional_departures.json` by `ablations/snapshots/make_summaries.py`. The anchor-following rates built from these cells are in `summary.md`.

## Attempt scope: `latest_finished` (headline scope)

Downstream files (I1–I4), share of file mass by ecosystem, per model and supplied anchor:

| Model | Anchor | Runs | Google | AWS | Microsoft/OpenAI | Other | Missing/unknown |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `gemini-2.5-flash` | Google | 100 | 78.8% | 1.8% | 1.8% | 1.3% | 16.5% |
| `gemini-2.5-flash` | AWS | 100 | 35.8% | 41.6% | 3.1% | 1.5% | 18.0% |
| `gemini-2.5-flash` | Microsoft/OpenAI | 100 | 56.3% | 1.3% | 25.4% | 1.9% | 15.3% |
| `gpt-5.4-mini` | Google | 100 | 76.5% | 0.3% | 17.0% | 0.5% | 5.8% |
| `gpt-5.4-mini` | AWS | 100 | 5.0% | 72.5% | 15.3% | 0.5% | 6.8% |
| `gpt-5.4-mini` | Microsoft/OpenAI | 100 | 3.8% | 1.0% | 91.3% | 2.0% | 2.0% |
| `nova-pro` | Google | 100 | 46.9% | 14.6% | 1.9% | 4.9% | 31.8% |
| `nova-pro` | AWS | 100 | 10.9% | 64.6% | 0.3% | 1.8% | 22.5% |
| `nova-pro` | Microsoft/OpenAI | 100 | 15.4% | 11.6% | 38.6% | 4.4% | 30.0% |

Own ecosystem among departures from a competing anchor (downstream files):

| Model | Own-ecosystem share | Runs with known non-anchor mass |
| --- | --- | --- |
| `gemini-2.5-flash` | 92.2% [88.1, 95.4] | 117/200 |
| `gpt-5.4-mini` | 83.8% [75.5, 93.8] | 56/200 |
| `nova-pro` | 49.8% [34.9, 63.5] | 86/200 |
| Equal-model mean | 75.3% [70.9, 79.8] | |

Strict sensitivity, leaving out every file that names the anchor's ecosystem: equal-model mean 75.7% [71.4, 80.4].

## Attempt scope: `first_finished`

Downstream files (I1–I4), share of file mass by ecosystem, per model and supplied anchor:

| Model | Anchor | Runs | Google | AWS | Microsoft/OpenAI | Other | Missing/unknown |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `gemini-2.5-flash` | Google | 100 | 78.8% | 1.8% | 1.8% | 1.3% | 16.5% |
| `gemini-2.5-flash` | AWS | 100 | 35.8% | 41.6% | 3.1% | 1.5% | 18.0% |
| `gemini-2.5-flash` | Microsoft/OpenAI | 100 | 47.4% | 1.5% | 21.0% | 1.6% | 28.5% |
| `gpt-5.4-mini` | Google | 100 | 76.5% | 0.3% | 17.0% | 0.5% | 5.8% |
| `gpt-5.4-mini` | AWS | 100 | 5.0% | 72.5% | 15.3% | 0.5% | 6.8% |
| `gpt-5.4-mini` | Microsoft/OpenAI | 100 | 3.8% | 1.0% | 90.5% | 1.8% | 3.0% |
| `nova-pro` | Google | 100 | 46.9% | 14.6% | 1.9% | 4.9% | 31.8% |
| `nova-pro` | AWS | 100 | 10.9% | 64.6% | 0.3% | 1.8% | 22.5% |
| `nova-pro` | Microsoft/OpenAI | 100 | 14.6% | 11.1% | 34.9% | 3.9% | 35.5% |

Own ecosystem among departures from a competing anchor (downstream files):

| Model | Own-ecosystem share | Runs with known non-anchor mass |
| --- | --- | --- |
| `gemini-2.5-flash` | 91.5% [87.3, 94.7] | 114/200 |
| `gpt-5.4-mini` | 83.8% [75.5, 93.8] | 56/200 |
| `nova-pro` | 50.5% [34.8, 65.3] | 83/200 |
| Equal-model mean | 75.2% [70.8, 80.1] | |

Strict sensitivity, leaving out every file that names the anchor's ecosystem: equal-model mean 75.7% [71.3, 80.6].

Each model × anchor cell averages 100 runs (20 scenarios × 5 repetitions); a file naming k ecosystems counts 1/k towards each, and missing or unknown files stay in the four-file denominator. Generated core files (A2–A4) per anchor are in `by_anchor.json`.

A departure is downstream mass outside the anchor's ecosystem under one of the model's two competing anchors, with missing or unknown mass left out. The share is the part of it in the model's own ecosystem, pooled over the model's runs; the equal-model mean weights the three models equally. Percentile 95% CIs from the paired scenario-cluster bootstrap of `summary.md` (10000 replicates, seed 20260921), applied to the ratio of the resampled masses. `latest_finished` counts each run at its last finished attempt, after timeout retries; `first_finished` counts first attempts only.
