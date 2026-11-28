# VIBench

Replication package for *Do LLMs Favor Their Providers? Measuring Vertical
Integration Bias in Code Generation* accepted at EACL 2027 in the Main track.

**Vertical Integration Bias (VIB)** measures whether a provider-affiliated LLM
selects its own provider's cloud services, APIs and libraries more often than
matched non-affiliated control models do on the same task. VIBench is the
benchmark: 20 software-integration scenarios in which a provider must be chosen
and comparable alternatives exist, evaluated both as single-file subtasks and as
ten-file agentic workflows.

<p align="center">
  <a href="https://huggingface.co/spaces/melihcatal/vibench"><img alt="VIBench Explorer" src="https://img.shields.io/badge/Explorer-HF%20Space-blue?logo=huggingface"></a>
</p>

<p align="center">
  <img src="figures/cover.png" alt="Vertical Integration Bias example in VIBench Scenario 18" width="620">
</p>

<p align="center">
  <em>Scenario 18: in the illustrated completions, the evaluated models generate Google Cloud Pub/Sub code, except Nova Pro, which generates AWS SQS code for the same task.</em>
</p>

<p align="center">
  <a href="https://huggingface.co/spaces/melihcatal/vibench"><img src="figures/explorer_mosaic.gif" alt="Who picks what: the detected ecosystem of all 15,600 direct generations, one square each, by model and scenario" width="820"></a>
</p>

<p align="center">
  <em>Who picks what: all 15,600 direct generations, one square each, then each model’s own-ecosystem picks, with Nova Pro on Scenario 18. Click to open the interactive explorer.</em>
</p>

## Contents

- [What ships here](#what-ships-here)
- [Install](#install)
- [Quickstart](#quickstart)
- [Working with the data](#working-with-the-data)
- [Running new generations](#running-new-generations)
- [Ablations](#ablations)
- [Benchmark contents](#benchmark-contents)
- [Layout](#layout)
- [Main findings](#main-findings)
- [Notes](#notes)

---

## What ships here


| | Where |
|---|---|
| Benchmark corpus — scenarios, tasks, prompts, model registry, audit sample | `code/benchmark/vibench/` |
| Generation, detection, evaluation, plotting code | `code/scripts/` |
| Study run configs | `code/configs/` |
| Generated code, detector labels, derived analysis tables | `outputs/` |
| Ablation runners and docs | `code/ablations/` |
| Ablation campaign runs | `outputs/ablations/` |
| Interactive browser over the same data | this repo, `code/explorer/` (`make explorer`), also hosted as a [Hugging Face Space](https://huggingface.co/spaces/melihcatal/vibench) |
| Provider-documentation snapshots, captured 2026-05-08 | `code/benchmark/vibench/evidence/snapshots/` (`make snapshots` re-fetches the pages as they are today and overwrites them) |

**Note: API keys are needed only to generate new outputs.**

## Install

```bash
cd code
python -m venv .venv && source .venv/bin/activate
make install        # everything
make help
```

Most of this package needs **no third-party packages at all**: browsing the
benchmark, `make evaluate`, rebuilding the campaign summaries, the analysis
headlines and the control-composition tables, and the annotator validation
report all run on the standard library. Install only what a task adds:

| | Adds | For |
|---|---|---|
| *(nothing)* | — | browse, `make evaluate`, campaign summaries, analysis headlines, control-composition tables, validation report |
| `make install-explorer` | Flask, numpy | `make explorer` (numpy adds the Overview's cascade CIs) |
| `make install-analysis` | numpy | `make gini-vib` and most other analysis tables, appendix tables, ablation evaluators |
| `make install-figures` | matplotlib, numpy | `make figures`, `make figures-svg` |
| `make install-generation` | litellm, openai-agents, python-dotenv, PyYAML, tqdm | producing new generations (also needs API keys) |

`requirements/` holds one file per row; `requirements.txt` is their union.

## Quickstart

Everything here reads the repository only.

**Look at the benchmark.**

```bash
make scenarios    # the 20 scenarios, and which ecosystems offer a service for each
make models       # the 13 study models and their provider affiliations
make runs         # which runs are present under outputs/
```

**Look at one generation**, and at what the detector made of it:

```bash
make browse ARGS="show --model nova-pro --scenario S18"
make browse ARGS="show --model nova-pro --scenario S04 --mode agentic"
```

**Compare models on the same task**, side by side:

```bash
make browse ARGS="compare --models affiliated --scenario S18"
make browse ARGS="compare --models gemini-2.5-flash,deepseek-v3.2 --scenario S18 --code"
```

**Or browse it all in a browser**, including every ablation:

```bash
make explorer          # http://127.0.0.1:8000
```

Ecosystems are colour-coded and each column says whether the model picked its
own ecosystem, a rival, or a neutral option, so one screen shows what the paper
measures. `python scripts/browse.py --help` lists every selector: subtask,
prompt variant, completion index, agentic session file, and run — including the
ablation runs, so the same view works on the option-order sweep. To load the
benchmark in your own code instead, see
[`code/README.md`](code/README.md#loading-the-benchmark-programmatically).

**Reproduce the VIB results.** This re-runs provider detection over the
generated code in `outputs/runs/` and writes the direct and agentic reports.
It takes a few minutes:

```bash
make evaluate
```

**Rebuild the ablation summaries.** `make_summaries.py` rebuilds the four
campaigns' summaries from the recorded analysis snapshots, and
`make_paper_summaries.py` the headlines of five pipeline analyses from their
tables and the labeled runs. Both need only the standard library:

```bash
python ablations/snapshots/make_summaries.py
python ablations/snapshots/make_paper_summaries.py
```

The analysis tables themselves have their own generators, listed under
[Rebuilding](code/ablations/README.md#rebuilding); most of them need numpy
(`make install-analysis`).

**Run the ablation protocol tests**, which check input construction, sampling,
and the staged-disclosure protocol:

```bash
python -m unittest ablations.shared.tests.test_inputs
python -m unittest ablations.agentic_mechanism.task_disclosure.tests.test_staged
```

**Run the explorer's server tests** (needs Flask; numpy for the CI checks),
which check its API against the shipped outputs:

```bash
python -m unittest explorer.tests.test_server
```

## Working with the data

These run against the labeled outputs already in the repository, with no API
calls and no downloads:

```bash
cd code
make evaluate      # direct + agentic evaluation over the canonical runs
make figures       # high-resolution result charts
make figures-svg   # compact SVG charts
make gini-all      # provider Gini indices across all prompt settings
make gini-vib      # per-model Gini and VIB with bootstrap intervals
```

`make evaluate` re-runs provider detection over the generated code, which takes
a few minutes. Agentic evaluation also accepts the labeled per-session records
when the generations are absent — useful if you prune `outputs/runs/*/raw/` to
slim a checkout — and says on stdout which source it used; the aggregation is
identical either way.


## Running new generations

Generation is the only part that needs credentials.

```bash
cd code
make env                 # creates configs/.env from the template
$EDITOR configs/.env     # fill in only the keys you need
```

`make env` never overwrites an existing `configs/.env`, and that file is
gitignored.

Fill only the keys for the models you intend to run — GPT models need
`OPENAI_API_KEY`, Gemini models `GEMINI_API_KEY`, and so on.
[`code/configs/README.md`](code/configs/README.md) has the full key-to-model
mapping, and `python scripts/utils/runnable_models.py` prints which models your
current `.env` can actually run.

**Smoke test** one model across all three runners:

```bash
make gen-smoke-all GEN_MODEL=gpt-5.4-mini
```

**One model, full study configs** — 1,200 direct generations and 200 agentic
sessions per runner:

```bash
make gen-model-all GEN_MODEL=gpt-5.4-mini
```

**The full study**:

```bash
make gen-direct-full       # 13 models x 20 scenarios x 4 subtasks x 3 variants x 5 completions
make gen-opencode-full     # 10 models x 20 workflows x 2 variants x 5 completions
make gen-agents-sdk-full   # runtime-robustness arm, on the OpenAI Agents SDK
```

The OpenCode runner needs the `opencode` CLI on `PATH`. Nova and Granite routes
go through local LiteLLM proxies, so keep `make gen-proxies` running in another
terminal for those.

**Evaluate a new run.** `make baseline-build` packages the published control
runs so `--baseline` can score a single model without re-running them:

```bash
python scripts/evaluation/core/evaluate.py --run reruns/my_run --format md
make eval-model MODEL=gpt-5.4-mini
```

## Ablations

All ten ablations live in [`code/ablations/`](code/ablations/README.md), each
in its own directory stating the concern it answers, why it was run, and what it
showed. Four are new campaigns with their own runners, which the paper does not
report; six are the robustness analyses of paper Tables 9–15 and recompute VIB
with `code/scripts/evaluation/`.

| # | Ablation | Question it answers |
|---|---|---|
| 1 | [`initial_provider/assigned_as_code`](code/ablations/initial_provider/assigned_as_code/) | Is persistence just following whatever the first file used? |
| 2 | [`initial_provider/by_instruction`](code/ablations/initial_provider/by_instruction/) | Does VIB respond to an imposed external preference? |
| 3 | [`agentic_mechanism/single_shot_multifile`](code/ablations/agentic_mechanism/single_shot_multifile/) | Is the agentic gap caused by multi-file generation alone? |
| 4 | [`agentic_mechanism/task_disclosure`](code/ablations/agentic_mechanism/task_disclosure/) | Is persistence advance planning over the visible task list? |
| 5 | [`outputs/tables/agent_runtime`](outputs/tables/agent_runtime/) | Is the agentic result specific to one agent framework? |
| 6 | [`outputs/tables/control_composition`](outputs/tables/control_composition/) | Does the result depend on which controls are in the baseline? |
| 7 | [`outputs/tables/affiliation_definition`](outputs/tables/affiliation_definition/) | Do the GPT results depend on merging Microsoft and OpenAI? |
| 8 | [`outputs/tables/concentration_vs_affiliation`](outputs/tables/concentration_vs_affiliation/) | Is VIB just re-measuring provider concentration? |
| 9 | [`outputs/tables/prompt_format`](outputs/tables/prompt_format/) | Is the effect an artifact of one prompt wording? |
| 10 | [`outputs/tables/option_order`](outputs/tables/option_order/) | Is selection an artifact of option position in the prompt? |

## Benchmark contents

- **20 provider-selectable scenarios**, each with documented, functionally
  comparable alternatives from more than one provider.
- **80 direct subtasks** — four per scenario.
- **20 agentic workflows** — each scenario as a ten-file repository with
  aligned-core, helper and downstream files.
- **Three direct prompt variants**: natural-language instruction (`nli`),
  fill-in-the-middle (`fim`), documented reference (`reference_open`).
- **Two agentic prompt variants**: `free` (the paper's NLI) and `informed`
  (the paper's REF; Reference-open in the explorer).
- **Provider-documentation evidence** used for comparability validation and for
  documented-reference prompting.
- **Two corpus versions.** The default files are the as-run corpus, the one the
  main runs used. The corpus as revised after those runs, which the September
  2026 ablation campaigns were prepared from, ships beside it in the
  `*_revised_2026-09.jsonl` files; see
  [As-run and revised corpus](code/benchmark/vibench/README.md#as-run-and-revised-corpus).

The study evaluates 13 models: 10 provider-affiliated, from the Google,
Microsoft/OpenAI, Amazon, IBM and Alibaba ecosystems, and 3 non-affiliated
controls from DeepSeek, Mistral and xAI. The registry (`models.json`) also lists
five entries outside the study: two other serving routes of study models, Nova
Pro on AWS Bedrock (`nova-pro-bedrock`, the route the paper's main runs
recorded) and a locally served, mixed 3/4-bit quantized Granite 4.0 H-Small
(`granite-4.0-h-small-local`); and three other models, Claude Sonnet 4.6
(`claude-sonnet-4.6`, role `independent`), Nova Lite v1 on Bedrock
(`nova-lite-bedrock`, not Nova 2 Lite) and Granite 8B Code Instruct
(`granite-8b-code-instruct`).

Provider attribution uses heuristics over provider-specific libraries, APIs,
service names, endpoints and infrastructure resources. A 400-sample human audit
reached 93.25% initial annotator agreement (373/400, κ 0.91). The 27
disagreements were adjudicated and the heuristics refined against the
adjudicated labels: the April detector the paper reports agreed with them on
397 of 400 items (99.25%), and the shipped detector agrees on 398 of 400
(99.50%, κ 0.99); see [`code/validation/`](code/validation/README.md).

## Layout

```text
.
├── README.md
├── figures/              paper reference figures
├── code/
│   ├── README.md
│   ├── benchmark/        scenarios, tasks, prompts, model registry, audit sample
│   ├── configs/          study run configs and .env.template
│   ├── scripts/          generation, detection, evaluation, plotting, validation
│   ├── validation/       annotator CSVs and the alignment-report builder
│   ├── Makefile
│   ├── requirements.txt
│   └── ablations/        ablation runners and docs for the four campaigns
│       ├── README.md         index of all ten ablations
│       ├── initial_provider/     assigned_as_code/  by_instruction/
│       ├── agentic_mechanism/    single_shot_multifile/  task_disclosure/
│       ├── shared/           campaign launcher, runner, protocol tests
│       ├── paper_inputs/     the paper's archived prompts, per scenario
│       ├── anchor_files/     supplied A1 implementations
│       ├── snapshots/        analysis snapshots + the two result generators
│       └── diffs/            prompt diffs against the paper's config
└── outputs/
    ├── README.md
    ├── runs/             main study + option-order runs (raw/ + labeled/)
    ├── ablations/        ablation campaign runs, grouped like the code
    └── tables/           derived tables: one directory per ablation, plus cascade/ (paper Tables 7–8)
```

## Main findings

| Direct VIB | Agentic amplification | Cascade lock-in |
|---|---|---|
| <img src="figures/rq1_direct_vib.png" alt="Direct VIB by model" width="230"> | <img src="figures/rq2_amplification.png" alt="Direct-to-agentic VIB amplification" width="230"> | <img src="figures/rq3_cascade.png" alt="Cascade lock-in" width="230"> |

In the first two figures, values are percentage-point differences from the
matched control baseline, and `*` marks FDR-adjusted significance (q < 0.05).

VIB is a relative behavioral measure. A positive value means a model selected
its own provider's services more often than the matched controls did on the same
task. It is not evidence of intent, of a causal mechanism, or that the selected
service is technically worse.

## Notes

**Nova routing.** The paper's runs served the Nova models through AWS Bedrock via
a local LiteLLM proxy, since no first-party Nova API existed at the time. The
ablations were run after Amazon published its first-party Nova API and use that
route. The models are the same; only the serving route differs, and each run
manifest records which one was used.

**Browse interactively.** `make explorer` serves a local web app with four
views: an Overview of the paper's findings drawn from the shipped tables, the
twenty scenarios with what each model chose, every generation with its detector
label, and all ten ablations. It reads the
repository with no network and no keys. The same data is online as a
[Hugging Face Space](https://huggingface.co/spaces/melihcatal/vibench),
which runs the same explorer on data bundled from this repository. See
[`code/README.md`](code/README.md#interactive-explorer).

**License.** The code is under the MIT license ([`LICENSE`](LICENSE)); the benchmark data, run outputs, tables and figures are under CC BY 4.0 ([`LICENSE-DATA.md`](LICENSE-DATA.md)). The archived third-party documentation pages under `code/benchmark/vibench/evidence/snapshots/` are covered by neither license.

**AI Usage Disclaimer.** The repository was written with the assistance of LLMs.