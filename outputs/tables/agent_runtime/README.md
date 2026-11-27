# Agentic runtime comparison (paper Table 12)

**Concern.** The agentic results might be specific to one agent framework
rather than to agentic generation.

**Why.** Repeat the agentic arm on a second runtime. The main results use
OpenCode; this arm uses the OpenAI Agents SDK with the same benchmark tasks,
prompt construction, and sampling.

**Result.** The sign of VIB agrees on both runtimes for 6 of 7 affiliated
models; only Qwen3.6-Plus flips (+3.3 to -0.9 pp). The Agents SDK estimate is
smaller in magnitude for 6 of 7; GPT-5.4 is the exception (+6.9 to +9.5 pp).
OpenCode is the paper's main runtime because it is open source,
provider-independent and supports custom model configurations; this arm checks
that the agentic VIB patterns are not specific to it. See
[`headline.md`](headline.md).

**Where.** `code/scripts/generation/run_agentic_litellm_agents.py` with
`code/configs/vibench/agentic/complete/agents_sdk_full_5c.yaml`. Run it with
`make gen-agents-sdk-full` from `code/`.

This directory holds both evaluator reports and the derived comparison. Rebuild
them from `code/` with:

```bash
python scripts/evaluation/core/evaluate_agentic.py --run agentic/complete/opencode_full_5c   --direct-run direct/complete/full_5c --from-labeled --output ../outputs/tables/agent_runtime/report_opencode.txt
python scripts/evaluation/core/evaluate_agentic.py --run agentic/complete/agents_sdk_full_5c --direct-run direct/complete/full_5c --from-labeled --output ../outputs/tables/agent_runtime/report_agents_sdk.txt
python ablations/snapshots/make_paper_summaries.py
```

`--from-labeled` reports from the runs' labeled sessions without re-running
detection, so nothing under `outputs/runs/` is rewritten. The headline's
SDK − OpenCode column is computed from the unrounded estimates, as in the paper.

`runtime_robustness.tex` is paper Table 12: OpenCode and Agents SDK VIB per
prompt variant, SDK − OpenCode, and the bootstrap p and BH q of that
difference; `runtime_robustness.csv` and `.json` hold the same rows unrounded,
with the difference's bootstrap CI. Rebuild them from `code/` with
`make runtime-table` (needs numpy). They differ from the printed Table 12 in 36
p/q cells, which are seed-dependent bootstrap values, and in 4 cells that print
0.0 where the paper prints −0.0 or +0.0; the VIB and Δ values and the
significance marks agree.
