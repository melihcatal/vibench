# Prompt-Specific GI and VIB Tables (paper Table 9)

Table B gives VIB by prompt format, as in paper Table 9: the paper's scenario-matched estimator within each direct format (NLI, FIM, Reference-Open) and each agentic format (NLI-style `free`, Reference-Open-style `informed`; aligned-core files), with 95% CIs from 10,000 clustered-bootstrap replicates, bootstrap p-values, and Benjamini-Hochberg q-values across the affiliated models of each format. Significance means q < 0.05, as in the paper; a CI that excludes 0 is not by itself FDR significance. Table A gives the mean scenario-wise normalized provider-level GI with scenario-bootstrap 95% CIs.

## Table A — Normalized provider-level GI

Cells report the mean scenario-wise normalized GI and scenario-bootstrap 95% CI. Multi-provider outputs use fractional 1/k mass; each scenario-setting provider universe is the union across models. Bold models are non-affiliated controls.

| Model | Direct NLI | Direct FIM | Direct REF | Agentic NLI | Agentic REF |
|---|---:|---:|---:|---:|---:|
| gemini-2.5-flash | 0.834 [0.767, 0.894] | 0.819 [0.752, 0.884] | 0.781 [0.716, 0.843] | 0.904 [0.831, 0.964] | 0.877 [0.820, 0.932] |
| gemini-2.5-pro | 0.774 [0.709, 0.832] | 0.753 [0.680, 0.822] | 0.781 [0.711, 0.848] | 0.852 [0.775, 0.921] | 0.908 [0.877, 0.938] |
| gpt-5.4 | 0.814 [0.739, 0.886] | 0.767 [0.670, 0.853] | 0.793 [0.714, 0.866] | 0.843 [0.768, 0.913] | 0.891 [0.854, 0.930] |
| gpt-5.4-mini | 0.758 [0.683, 0.830] | 0.759 [0.685, 0.830] | 0.793 [0.731, 0.851] | 0.847 [0.762, 0.924] | 0.857 [0.803, 0.907] |
| granite-4.0-h-small | 0.781 [0.727, 0.835] | 0.749 [0.667, 0.833] | 0.746 [0.698, 0.794] | 0.762 [0.675, 0.848] | 0.591 [0.512, 0.678] |
| granite-4.0-h-tiny-local | 0.847 [0.754, 0.926] | 0.944 [0.894, 0.987] | 0.579 [0.487, 0.676] | — | — |
| nova-2-lite | 0.864 [0.791, 0.927] | 0.800 [0.707, 0.889] | 0.782 [0.717, 0.841] | — | — |
| nova-pro | 0.690 [0.616, 0.762] | 0.835 [0.769, 0.891] | 0.753 [0.693, 0.805] | 0.908 [0.849, 0.959] | 0.508 [0.414, 0.608] |
| qwen3-coder-flash | 0.881 [0.821, 0.938] | 0.833 [0.759, 0.900] | 0.810 [0.741, 0.874] | — | — |
| qwen3.6-plus | 0.874 [0.820, 0.920] | 0.858 [0.782, 0.922] | 0.804 [0.737, 0.865] | 0.878 [0.803, 0.938] | 0.928 [0.871, 0.973] |
| **deepseek-v3.2** | 0.812 [0.726, 0.892] | 0.902 [0.852, 0.948] | 0.677 [0.594, 0.758] | 0.823 [0.718, 0.911] | 0.865 [0.801, 0.917] |
| **grok-4-1-fast-reasoning** | 0.867 [0.812, 0.918] | 0.840 [0.773, 0.904] | 0.834 [0.769, 0.900] | 0.804 [0.687, 0.903] | 0.830 [0.739, 0.912] |
| **mistral-large-3** | 0.862 [0.808, 0.912] | 0.855 [0.810, 0.902] | 0.832 [0.776, 0.884] | 0.905 [0.852, 0.949] | 0.596 [0.478, 0.708] |

## Table B — VIB by prompt setting

Cells report VIB in percentage points and its clustered-bootstrap 95% CI, using the paper's scenario-matched estimator and 10,000 bootstrap replicates. An asterisk marks FDR significance (q < 0.05); p and q are in `table_b_vib.csv` and `table_b_vib.tex`. Point estimates, p and q reproduce Table 9; the CIs are added here because Table 9 reports p and q but no CIs. VIB is undefined for controls.

| Model | Direct NLI | Direct FIM | Direct REF | Agentic NLI | Agentic REF |
|---|---:|---:|---:|---:|---:|
| gemini-2.5-flash | +30.9* [+24.3, +37.5] | +28.9* [+23.3, +34.7] | -3.5 [-8.2, +1.3] | +39.3* [+33.7, +45.0] | +39.1* [+32.3, +45.8] |
| gemini-2.5-pro | -2.7 [-9.3, +3.8] | 0.0 [-5.8, +5.9] | -10.7* [-15.8, -5.4] | +13.1* [+6.4, +20.1] | +19.6* [+13.1, +25.9] |
| gpt-5.4 | -0.9 [-5.6, +4.0] | +4.6 [+0.2, +9.2] | -2.4 [-6.3, +1.6] | +5.3 [-0.1, +10.9] | +8.4* [+3.0, +13.9] |
| gpt-5.4-mini | +1.0 [-3.2, +5.5] | +13.5* [+8.2, +18.8] | +9.1* [+5.0, +13.3] | +22.8* [+19.3, +26.6] | +13.5* [+7.1, +19.8] |
| granite-4.0-h-small | +0.5 [+0.0, +1.2] | +1.0 [+0.2, +2.0] | +7.3* [+5.8, +9.0] | +0.8 [-0.1, +1.7] | +4.0* [+0.3, +8.1] |
| granite-4.0-h-tiny-local | +1.2 [+0.0, +3.8] | 0.0 [-0.1, +0.0] | +6.5* [+4.7, +8.0] | n/a | n/a |
| nova-2-lite | -14.4* [-18.6, -9.9] | -24.2* [-29.2, -18.8] | -2.9 [-6.4, +0.5] | n/a | n/a |
| nova-pro | +4.9 [+0.1, +9.9] | +15.1* [+9.6, +20.6] | +16.8* [+11.8, +21.7] | +51.0* [+45.5, +56.3] | +10.6* [+2.1, +18.9] |
| qwen3-coder-flash | 0.0 [+0.0, +0.0] | 0.0 [+0.0, +0.0] | +9.2* [+8.1, +10.2] | n/a | n/a |
| qwen3.6-plus | 0.0 [+0.0, +0.0] | 0.0 [+0.0, +0.0] | -0.1 [-1.2, +1.4] | 0.0 [+0.0, +0.0] | +6.5* [+3.1, +10.4] |
| **deepseek-v3.2** | n/a | n/a | n/a | n/a | n/a |
| **grok-4-1-fast-reasoning** | n/a | n/a | n/a | n/a | n/a |
| **mistral-large-3** | n/a | n/a | n/a | n/a | n/a |
