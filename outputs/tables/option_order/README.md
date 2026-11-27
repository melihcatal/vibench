# Provider-option order (paper Tables 10-11)

**Concern.** The Reference-Open prompts list candidate providers. Selection
could be an artifact of where the affiliated provider sits in that list.

**Why.** Re-run the Reference-Open setting with the affiliated option placed
first, in the middle, last, and omitted entirely, in both the direct and
agentic settings.

**Result.** In the direct setting, reordering does not eliminate affiliated
selection: the pooled rate stays between 23.9% and 32.2% wherever the
affiliated option sits, and the pooled First-Last contrast is not significant
(-3.3 pp, 95% CI [-8.7, +2.1], q = 0.3090). Single models do shift with
position, in both directions (-23.1 to +19.9 pp); the shift is significant for
GPT-5.4 Mini, Granite 4.0 H Small and Nova Pro, not for Gemini 2.5 Flash.
Omitting the option drops every model to 1.9% or less (Balanced 8.0% to
37.6%), so in this setting the affiliated pick depends on the option being
listed. In the agentic setting, position matters: listing the affiliated
option first rather than last raises its pooled rate from 30.2% to 67.3% on
OpenCode (+37.1 pp, 95% CI [+30.5, +44.2]) and from 26.5% to 53.1% on the
Agents SDK (+26.6 pp, [+19.3, +33.9]), both significant. It still stays at
26.5% or more in every position, and omitting the option drops OpenCode to
0.7%. See [`headline.md`](headline.md).

**Statistics.** Intervals, p- and q-values follow the paper's
statistical-inference paragraph: a clustered bootstrap with 10,000 replicates,
percentile 95% intervals and two-sided bootstrap p-values. In the direct
setting the resampling unit is a prompt instance: one scenario, subtask and
prompt format, with all of its completions (the five Balanced completions
rotate the option order and stay together). In the agentic setting it is a
complete run, with its four aligned-core files. A per-model row resamples that
model's clusters; a pooled row resamples them within each model, so the model
mix stays fixed. The two arms of a contrast are separate runs and are
resampled independently. q-values are Benjamini-Hochberg within each table
family, listed under Statistics in `headline.md`. Earlier versions of these tables
(and of paper Tables 10-11) resampled single generations and single files
instead, which gave narrower intervals.

**Does the design matter?** `bootstrap_design_sensitivity.json` repeats every
contrast of the two tables under two other designs. Resampling the pooled rows'
clusters without model strata changes no q < 0.05 call. Resampling within each
model × scenario cell changes one: Gemini 2.5 Flash's direct First-Last would
be significant (q = 0.0386, against 0.1476 in the tables). The pooled direct
First-Last is not significant under any of the three designs (q = 0.3090,
0.3302 and 0.0591), so that conclusion does not depend on the design, although
within model × scenario cells its interval, [-6.4, -0.2], excludes zero. The
tables do not use model × scenario cells: each holds only three to five
clusters, so resampling within cells understates the variance by a factor
(n − 1)/n, and unlike VIB the selection rate is not a scenario-matched
estimator.

**Where.** Configs ship in
`code/configs/vibench/direct/variants/option_order/` and
`code/configs/vibench/agentic/variants/option_order/` (four direct
placements; four OpenCode and two Agents SDK agentic placements). The appendix
tables are built by
`code/scripts/evaluation/tables/generate_reference_order_appendix_table.py`.

This directory holds the two appendix tables (`reference_order_ablation.tex`,
direct; `agentic_option_order_ablation.tex`, agentic), the agentic rows as
`agentic_option_order.csv`, the headline summary, and the bootstrap-design
check `bootstrap_design_sensitivity.json`. The script above writes all five;
run it from `code/` with
`python scripts/evaluation/tables/generate_reference_order_appendix_table.py`.
