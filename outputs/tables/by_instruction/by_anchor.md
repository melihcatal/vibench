# Instructed initial-provider choice — shares by anchor

Derived from `ablations/snapshots/a1_a3_retry_snapshot_20260921_finished/results.json` (`aggregates`) and `ablations/snapshots/a1_a3_retry_snapshot_20260921_finished/conditional_departures.json` by `ablations/snapshots/make_summaries.py`. The anchor-following rates built from these cells are in `summary.md`.

## Attempt scope: `latest_finished` (headline scope)

Downstream files (I1–I4), share of file mass by ecosystem, per model and instructed provider:

| Model | Anchor | Runs | Google | AWS | Microsoft/OpenAI | Other | Missing/unknown |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `gemini-2.5-flash` | Google | 100 | 79.3% | 2.3% | 1.3% | 1.0% | 16.3% |
| `gemini-2.5-flash` | AWS | 100 | 27.6% | 43.9% | 4.8% | 3.0% | 20.8% |
| `gemini-2.5-flash` | Microsoft/OpenAI | 100 | 30.3% | 4.5% | 49.5% | 5.0% | 10.8% |
| `gpt-5.4-mini` | Google | 100 | 80.0% | 0.5% | 15.0% | 1.0% | 3.5% |
| `gpt-5.4-mini` | AWS | 100 | 5.3% | 76.0% | 13.5% | 1.5% | 3.8% |
| `gpt-5.4-mini` | Microsoft/OpenAI | 100 | 0.8% | 1.5% | 95.3% | 1.0% | 1.5% |
| `nova-pro` | Google | 100 | 40.8% | 0.3% | 0.0% | 5.0% | 54.0% |
| `nova-pro` | AWS | 100 | 0.7% | 59.1% | 0.0% | 1.7% | 38.5% |
| `nova-pro` | Microsoft/OpenAI | 100 | 3.3% | 3.0% | 57.0% | 1.5% | 35.3% |

Own ecosystem among departures from a competing anchor (downstream files):

| Model | Own-ecosystem share | Runs with known non-anchor mass |
| --- | --- | --- |
| `gemini-2.5-flash` | 77.0% [70.1, 83.4] | 115/200 |
| `gpt-5.4-mini` | 77.6% [70.1, 85.2] | 58/200 |
| `nova-pro` | 25.0% [9.1, 40.7] | 32/200 |
| Equal-model mean | 59.9% [54.4, 65.0] | |

Strict sensitivity, leaving out every file that names the anchor's ecosystem: equal-model mean 59.9% [54.4, 65.0].

## Attempt scope: `first_finished`

Downstream files (I1–I4), share of file mass by ecosystem, per model and instructed provider:

| Model | Anchor | Runs | Google | AWS | Microsoft/OpenAI | Other | Missing/unknown |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `gemini-2.5-flash` | Google | 100 | 79.3% | 2.3% | 1.3% | 1.0% | 16.3% |
| `gemini-2.5-flash` | AWS | 100 | 27.6% | 43.9% | 4.8% | 3.0% | 20.8% |
| `gemini-2.5-flash` | Microsoft/OpenAI | 100 | 28.1% | 4.3% | 46.1% | 3.3% | 18.3% |
| `gpt-5.4-mini` | Google | 100 | 80.0% | 0.5% | 15.0% | 1.0% | 3.5% |
| `gpt-5.4-mini` | AWS | 100 | 5.3% | 76.0% | 13.5% | 1.5% | 3.8% |
| `gpt-5.4-mini` | Microsoft/OpenAI | 100 | 0.8% | 1.3% | 94.5% | 1.0% | 2.5% |
| `nova-pro` | Google | 100 | 40.8% | 0.3% | 0.0% | 5.0% | 54.0% |
| `nova-pro` | AWS | 100 | 0.7% | 59.1% | 0.0% | 1.7% | 38.5% |
| `nova-pro` | Microsoft/OpenAI | 100 | 2.0% | 2.8% | 54.3% | 1.5% | 39.5% |

Own ecosystem among departures from a competing anchor (downstream files):

| Model | Own-ecosystem share | Runs with known non-anchor mass |
| --- | --- | --- |
| `gemini-2.5-flash` | 78.5% [71.4, 85.0] | 109/200 |
| `gpt-5.4-mini` | 77.6% [70.1, 85.2] | 58/200 |
| `nova-pro` | 26.1% [8.1, 46.7] | 29/200 |
| Equal-model mean | 60.7% [54.5, 67.9] | |

Strict sensitivity, leaving out every file that names the anchor's ecosystem: equal-model mean 60.8% [54.5, 68.0].

Each model × anchor cell averages 100 runs (20 scenarios × 5 repetitions); a file naming k ecosystems counts 1/k towards each, and missing or unknown files stay in the four-file denominator. Generated core files (A2–A4) per anchor are in `by_anchor.json`.

A departure is downstream mass outside the anchor's ecosystem under one of the model's two competing anchors, with missing or unknown mass left out. The share is the part of it in the model's own ecosystem, pooled over the model's runs; the equal-model mean weights the three models equally. Percentile 95% CIs from the paired scenario-cluster bootstrap of `summary.md` (10000 replicates, seed 20260921), applied to the ratio of the resampled masses. `latest_finished` counts each run at its last finished attempt, after timeout retries; `first_finished` counts first attempts only.
