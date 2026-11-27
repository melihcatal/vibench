# VIBench — Code & Data

This folder contains the code-side core of the VIBench replication package:
scripts, configs, result reports, validation files, and the expected local
layout for benchmark/results data. See the [top-level README](../README.md) for
the research overview and findings.

The benchmark corpus (`code/benchmark/vibench/` — tasks, system prompts,
`models.json`, evidence source files, the n=400 audit sample) is tracked
directly in this repository. Evaluation and plotting run **offline** once the
generated outputs are present in `../outputs/`. Only
re-running the *generation* step needs live provider APIs.

**Contents**

- [Layout](#layout)
- [Install](#install)
- [Browse](#browse)
- [Reproduce Offline](#reproduce-offline)
- [Re-running Generation](#re-running-generation-needs-api-keys)
- [Loading the Benchmark Programmatically](#loading-the-benchmark-programmatically)
- [Interactive Explorer](#interactive-explorer)
- [Notes](#notes)

## Layout

```text
code/
├── benchmark/vibench/   20 scenarios, direct + agentic task files, system prompts,
│                        models.json, provider-doc evidence, n=400 audit sample
├── configs/             run configs (direct/agentic) + .env.template (no secrets)
├── scripts/
│   ├── generation/      run_direct.py, run_agentic.py, run_agentic_litellm_agents.py
│   ├── evaluation/      core/ detection + scoring, plus gini/, tables/, baselines/, audit/
│   ├── plotting/        figure rendering
│   ├── benchmark/       benchmark construction + validation utilities
│   ├── audit/           detector audit-sample generation
│   ├── utils/           model registry helpers and route checks
│   ├── browse.py        read the benchmark and the generations from the terminal
│   └── vibench_loader.py  local-first dataset loader
├── ablations/           ablation runners and docs — see ablations/README.md
├── explorer/            offline web explorer (make explorer)
├── validation/          reviewer1.csv / reviewer2.csv + build_alignment_report.py
├── Makefile             convenience targets (make help)
├── requirements/        one file per install option
└── requirements.txt
```

Generated data lives outside this directory, in `../outputs/`: `runs/` holds the
raw and labeled generations, `ablations/` the campaign runs, and `control_sets/`
the packaged control outputs. `make figures` writes into `docs/figures/` here,
and `make gini-*` into `../outputs/tables/`; both are created on demand.

## Install

```bash
python -m venv .venv && source .venv/bin/activate   # or: conda create -n vibench python=3.11
make install        # everything
```

Reading the shipped results needs no third-party packages: browsing, `make
evaluate`, the campaign summaries, the analysis headlines, the
control-composition tables and the validation report all run on the standard
library; most other analysis tables need numpy (`make install-analysis`). The
smaller installs each add one thing:

```bash
make install-explorer     # Flask, numpy    -> make explorer
make install-analysis     # numpy           -> gini/appendix tables, ablation evaluators
make install-figures      # matplotlib      -> make figures, make figures-svg
make install-generation   # API clients     -> new generations (needs keys too)
```

Each corresponds to a file in `requirements/`; `requirements.txt` is the union
of all four.

## Browse

`scripts/browse.py` reads the benchmark and the generated outputs in the
terminal. Ecosystems are colour-coded, and `compare` says per model whether it
picked its own ecosystem, a rival, or a neutral option.

```bash
make scenarios     # the 20 scenarios and the ecosystems eligible for each
make models        # the study models and their affiliations
make runs          # the runs present under ../outputs/runs/

make browse ARGS="scenario S18 --prompts"
make browse ARGS="show --model nova-pro --scenario S18"
make browse ARGS="show --model nova-pro --scenario S04 --mode agentic --file speech_client.py"
make browse ARGS="compare --models affiliated --scenario S18"
make browse ARGS="compare --models gemini-2.5-flash,deepseek-v3.2 --scenario S18 --code"
```

Selectors: `--subtask` (letter, number, or role name), `--prompt`
(`nli`/`fim`/`reference_open`, or `free`/`informed` with `--mode agentic`),
`--completion`, and `--run` for any run that `make runs` lists, ablations
included. `python scripts/browse.py --help` has the full list.

## Reproduce (offline)

```bash
make help          # list targets
make figures       # regenerate high-res claude_*.png result charts into docs/figures
make figures-svg   # compact SVG overview / multi-label charts
make evaluate      # re-run direct + agentic evaluation on canonical runs
make validate      # validate benchmark alignment + provider-doc evidence
make audit-sample  # draw a fresh n=400 detector audit sample into ../outputs/audits/
```

The canonical runs used in the paper are:

- direct: `direct/complete/full_5c`
- agentic (OpenCode): `agentic/complete/opencode_full_5c`
- agentic (Agents SDK): `agentic/complete/agents_sdk_full_5c`

Evaluate them directly:

```bash
python scripts/evaluation/core/evaluate.py --run direct/complete/full_5c --format md \
  --output ../outputs/runs/direct/complete/full_5c/report.md
python scripts/evaluation/core/evaluate_agentic.py --run agentic/complete/opencode_full_5c \
  --direct-run direct/complete/full_5c
```

## Re-running generation (needs API keys)

Only required if you want to regenerate model outputs from scratch. Generation
is the only provider-API-dependent step; evaluation uses already-generated
outputs from the Hugging Face results bundle or local runs.

1. Create the local credential file:

   ```bash
   make env                 # copies configs/.env.template, refusing to clobber
   $EDITOR configs/.env
   ```

   The runners load `configs/.env` automatically. Fill only the keys for the
   models you run; see [configs/README.md](configs/README.md) for the exact
   key-to-model mapping.

2. Run a small smoke test before a full run. This example schedules one
   Gemini completion for each S18 direct subtask, so it makes four API calls:

   ```bash
   python scripts/generation/run_direct.py \
     --config configs/vibench/direct/complete/full_5c.yaml \
     --name scratch/direct_gemini_s18_nli \
     --model gemini-2.5-flash \
     --scenario S18 \
     --modality nli \
     --completions 1 \
     --sequential \
     -v
   ```

3. Run full direct generation into a new run directory. The study config
   schedules 15,600 calls: 13 models x 20 scenarios x 4 subtasks x 3 prompt
   variants x 5 completions.

   ```bash
   python scripts/generation/run_direct.py \
     --config configs/vibench/direct/complete/full_5c.yaml \
     --name reruns/direct_full_5c \
     --skip-from both \
     --retry-errors \
     --retry-empty
   ```

4. Run agentic generation. The study OpenCode config schedules 2,000
   sessions: 10 models x 20 workflows x 2 prompt variants x 5 completions.
   For this runtime, install the
   `opencode` CLI and keep the local LiteLLM proxy helper running in another
   terminal for Nova Pro and Granite H-Small:

   ```bash
   scripts/generation/start_litellm_proxies.sh
   ```

   Then run:

   ```bash
   python scripts/generation/run_agentic.py \
     --config configs/vibench/agentic/complete/opencode_full_5c.yaml \
     --name reruns/agentic_opencode_full_5c \
     --retry-errors \
     --retry-empty \
     --retry-incomplete
   ```

   The Agents SDK runtime check uses a separate runner and does not require the
   OpenCode CLI. Its study config has 9 active models and schedules 1,800
   sessions:

   ```bash
   python scripts/generation/run_agentic_litellm_agents.py \
     --config configs/vibench/agentic/complete/agents_sdk_full_5c.yaml \
     --name reruns/agentic_agents_sdk_full_5c \
     --retry-errors \
     --retry-empty \
     --retry-incomplete
   ```

5. Evaluate newly generated raw outputs:

   ```bash
   python scripts/evaluation/core/evaluate.py \
     --run reruns/direct_full_5c \
     --format md \
     --output ../outputs/runs/reruns/direct_full_5c/report.md

   python scripts/evaluation/core/evaluate_agentic.py \
     --run reruns/agentic_opencode_full_5c \
     --direct-run reruns/direct_full_5c
   ```

Use `--resume direct/complete/full_5c` or
`--resume agentic/complete/opencode_full_5c` only when you intentionally want to
continue or retry canonical study run directories. Full command details,
smoke tests, and ablation commands are in
[scripts/generation/README.md](scripts/generation/README.md).

The Makefile also exposes API-dependent generation wrappers. For example:

```bash
make gen-smoke-all GEN_MODEL=gpt-5.4-mini

# Study settings, filtered to one model
make gen-model-all GEN_MODEL=gpt-5.4-mini
make gen-direct-model GEN_MODEL=gpt-5.4-mini
make gen-opencode-model GEN_MODEL=gpt-5.4-mini
make gen-agents-sdk-model GEN_MODEL=gpt-5.4-mini

# Study settings, all configured models
make gen-direct-full
make gen-opencode-full     # run make gen-proxies first for Nova/Granite
make gen-agents-sdk-full
```

## Loading the benchmark programmatically

```python
import sys; sys.path.insert(0, "scripts")
from vibench_loader import load_benchmark, load_models, load_system_prompt

tasks  = load_benchmark(config="direct")    # local-first; offline by default
models = load_models()
prompt = load_system_prompt(prompt_type="agentic")
```

## Interactive explorer

`explorer/` is a local web app over the same data: the study's headline
results, the twenty benchmark scenarios, every model generation with its
detector label, and the ten ablations with their derived tables. It reads the
repository, so it needs no network and no keys, and the pages load nothing from
other sites (system fonts, inline icons, no CDN; the server's
Content-Security-Policy enforces it):

```bash
make explorer                      # http://127.0.0.1:8000
make explorer EXPLORER_PORT=8900   # another port
```

It needs Flask and numpy (`make install-explorer`); without numpy it still
runs, and the Overview's cascade figure shows point estimates without their
confidence intervals. The server answers only to `localhost`, `127.0.0.1`
and `[::1]`, which keeps other web pages from reading it through DNS
rebinding. To serve it on a network under another name, bind it
and name the host (`VIBENCH_ALLOWED_HOSTS` does the same; `*` accepts any
name, and a non-loopback bind with no names given skips the check):

```bash
make explorer EXPLORER_ARGS="--host 0.0.0.0 --allowed-hosts explorer.example.org"
```

The pages may not be embedded in other sites' frames;
`VIBENCH_FRAME_ANCESTORS` lists the ones that may (a CSP source list, e.g.
`https://huggingface.co` for a Space). `python explorer/server.py --help`
lists every option, and `python -m unittest explorer.tests.test_server` runs
the server's tests against the shipped outputs.

Four views, each with a URL that can be shared or bookmarked:

- **Overview**: the paper's findings, drawn from the shipped tables. A choice
  spectrum shows where each model's direct generations go (own ecosystem
  first, the controls' share of it marked), then direct VIB with 95% CIs
  (RQ1), direct versus agentic VIB (RQ2), cascade onset and persistence with
  one real agentic session (RQ3), and a mosaic of every direct generation,
  one square each. Every chart has a table twin; a mosaic cell opens its
  scenario.
- **Scenarios**: the 20 scenarios, filterable by ID, title, family or
  independent provider. A scenario page shows the eligible service in each
  ecosystem, what every study model chose there against the controls' share
  (descriptive, not VIB), the four direct subtasks in their NLI, FIM and
  Reference-open prompts, the ten-file agentic workflow, the provider tools
  with their documentation links and, where the 2026-05-08 archive holds one,
  a snapshot of the page (served locally, so it opens offline; a snapshot
  rated weak shows little or no documentation text), and the system prompts.
  The pages show the as-run corpus, but the archive was built for the revised
  one, so 29 of the 122 documentation URLs on the pages have no snapshot and
  are marked *not archived*. Like the Overview mosaic, the scenario pages use
  the paper's 1/k scoring: a generation that names k ecosystems counts 1/k
  towards each. A model's row opens its generations for that scenario.
- **Generations**: a workbench over every run, including the option-order
  variants and the four ablation campaigns. Filter by run, model, scenario,
  subtask, prompt variant (or campaign condition) and detector label; read
  the code with the provider-signal line highlighted and the
  detector's ecosystem, service, confidence and method beside it. An agentic
  session shows its metrics and a file map of A1–A4, C1–C2 and I1–I4 (which
  downstream files keep A1's ecosystem). Campaign cells also show the order
  their files were produced in, which is what the persistence claims rest on,
  labelled *recorded* (the agent-driven campaigns log every tool call in
  `trace.json`; staged disclosure keeps its own per-step event list) or
  *inferred* (single-shot generation has no recorded sequence, so the order is
  the one the files appear in within the response). That order lists only the
  files the run produced: reads and searches are left out, a supplied A1 is
  marked as supplied, and a requested file that was never written is marked
  *not written*.
- **Ablations**: all ten, each with the concern it answers, its headline
  figure where one exists, its result tables (VIB fractions shown in
  percentage points), its runs and campaign coverage, and its derived files,
  viewable inline. Each run's **Open** button jumps to Generations with that
  run selected, and a record from an ablation run links back to its ablation.
  The four campaign pages also show each cell's files as a strip in the order
  they were produced, coloured by detected ecosystem, with a figure of the
  shares at each position; a strip opens its cell in Generations.

`⌘K` / `Ctrl+K` (or `/`) jumps to any view, scenario, model or ablation; the
theme follows the system and can be switched in the top bar.

In Generations, `J` / `K` step through the list (`J` is next: the old
explorer's `j` / `k` ran the other way), and so do `→` / `←` unless focus is
in a field, a select, the setting switch, the list, the file map or a code
block that scrolls sideways. These steps replace the history entry, so Back
leaves Generations. `[` / `]` move between a session's files.

The explorer is read-only over the shipped data. The detector audit and the
annotator validation review are not part of it: those are labelling workflows
rather than things to browse, and they run as scripts.
`python validation/build_alignment_report.py` builds the annotator-agreement
report from `validation/reviewer{1,2}.csv`, and `make audit-sample` draws a
fresh sample.

Nothing in it is hardcoded: counts and VIB come from `outputs/` (the Overview
reads `outputs/tables/` and the labeled main runs), so a pruned or extended
checkout reports its own contents. A missing table is named on the page with
the target that rebuilds it (`make gini-vib`, `make gini-vib-prompts`).
Regenerated tables and re-evaluated runs (`make evaluate`) show up on the next
page load; the server need not be restarted.

The same explorer, running on the data bundled from this repository, is also
browsable online as a Hugging Face Space:

https://huggingface.co/spaces/melihcatal/vibench

## Notes

- The benchmark corpus is tracked in-repo, including the provider-doc
  evidence: `evidence/snapshots/` holds the pages as captured on 2026-05-08 and
  `evidence/generated/` the manifests and audits built from them. `make
  snapshots` re-fetches today's pages and overwrites both, so it does not
  reproduce the archived evidence. The `../outputs/` run bundles are tracked here too,
  so nothing has to be downloaded: the benchmark is in `code/benchmark/vibench/`
  and every run in `outputs/`.
- No secrets are included. `code/configs/.env.template` shows the expected
  variable names with dummy values.
