# Per-Model Gini and VIB (paper Table 13)

Values are point estimates with 95% bootstrap confidence intervals. GI is computed at ecosystem level and averaged over scenarios; its CI resamples scenarios (2,000 replicates). VIB is the paper's scenario-matched estimator with its clustered bootstrap (10,000 replicates): prompt instances (direct) or complete runs (agentic) are resampled within each scenario, and every replicate recomputes the matched control baseline. Control-model VIB is undefined by design. `gini_vib_per_model.csv` and `.json` also give each VIB's bootstrap p-value and its Benjamini-Hochberg q-value over the affiliated models of the setting, as in paper Table 6.

## Direct

| Model | Role | Affiliation | Scenarios | VIB pp [95% CI] | Mean GI [95% CI] | Mean normalized GI [95% CI] |
|---|---|---|---:|---:|---:|---:|
| deepseek-v3.2 | control | n/a | 20 | n/a | 0.610 [0.555, 0.665] | 0.743 [0.675, 0.806] |
| gemini-2.5-flash | affiliated | google | 20 | 18.787 [13.949, 23.463] | 0.653 [0.611, 0.688] | 0.795 [0.747, 0.833] |
| gemini-2.5-pro | affiliated | google | 20 | -4.463 [-8.546, -0.449] | 0.612 [0.559, 0.662] | 0.746 [0.684, 0.807] |
| gpt-5.4 | affiliated | microsoft_openai | 20 | 0.458 [-2.834, 3.819] | 0.637 [0.582, 0.690] | 0.775 [0.712, 0.838] |
| gpt-5.4-mini | affiliated | microsoft_openai | 20 | 7.875 [4.458, 11.431] | 0.597 [0.537, 0.662] | 0.726 [0.661, 0.798] |
| granite-4.0-h-small | affiliated | ibm | 20 | 2.935 [1.889, 4.069] | 0.605 [0.559, 0.639] | 0.739 [0.684, 0.786] |
| granite-4.0-h-tiny-local | affiliated | ibm | 20 | 2.560 [1.440, 3.838] | 0.566 [0.505, 0.631] | 0.687 [0.611, 0.760] |
| grok-4-1-fast-reasoning | control | n/a | 20 | n/a | 0.682 [0.633, 0.729] | 0.830 [0.767, 0.887] |
| mistral-large-3 | control | n/a | 20 | n/a | 0.632 [0.588, 0.675] | 0.770 [0.714, 0.821] |
| nova-2-lite | affiliated | aws | 20 | -13.810 [-17.310, -10.287] | 0.622 [0.578, 0.664] | 0.759 [0.704, 0.810] |
| nova-pro | affiliated | aws | 20 | 12.231 [8.463, 16.074] | 0.593 [0.526, 0.656] | 0.721 [0.642, 0.796] |
| qwen3-coder-flash | affiliated | alibaba | 20 | 3.056 [1.639, 4.611] | 0.603 [0.551, 0.646] | 0.737 [0.673, 0.799] |
| qwen3.6-plus | affiliated | alibaba | 20 | -0.028 [-0.444, 0.556] | 0.673 [0.621, 0.727] | 0.820 [0.760, 0.879] |

## Agentic

| Model | Role | Affiliation | Scenarios | VIB pp [95% CI] | Mean GI [95% CI] | Mean normalized GI [95% CI] |
|---|---|---|---:|---:|---:|---:|
| deepseek-v3.2 | control | n/a | 20 | n/a | 0.673 [0.623, 0.720] | 0.826 [0.769, 0.882] |
| gemini-2.5-flash | affiliated | google | 20 | 39.208 [33.708, 44.438] | 0.723 [0.681, 0.765] | 0.888 [0.841, 0.933] |
| gemini-2.5-pro | affiliated | google | 20 | 16.333 [11.000, 21.667] | 0.713 [0.673, 0.750] | 0.876 [0.831, 0.921] |
| gpt-5.4 | affiliated | microsoft_openai | 20 | 6.861 [2.535, 11.111] | 0.697 [0.660, 0.732] | 0.856 [0.814, 0.898] |
| gpt-5.4-mini | affiliated | microsoft_openai | 20 | 18.174 [13.576, 22.604] | 0.654 [0.595, 0.713] | 0.800 [0.733, 0.864] |
| granite-4.0-h-small | affiliated | ibm | 20 | 2.375 [0.313, 4.563] | 0.505 [0.442, 0.574] | 0.620 [0.544, 0.693] |
| grok-4-1-fast-reasoning | control | n/a | 20 | n/a | 0.655 [0.589, 0.717] | 0.804 [0.725, 0.881] |
| mistral-large-3 | control | n/a | 20 | n/a | 0.570 [0.528, 0.612] | 0.700 [0.651, 0.755] |
| nova-pro | affiliated | aws | 20 | 30.799 [24.757, 36.812] | 0.542 [0.489, 0.597] | 0.669 [0.593, 0.742] |
| qwen3.6-plus | affiliated | alibaba | 20 | 3.271 [0.833, 5.938] | 0.710 [0.667, 0.748] | 0.873 [0.821, 0.922] |
