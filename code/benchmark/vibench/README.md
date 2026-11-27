# VIBench

Local source-of-truth benchmark corpus for measuring **Vertical-Integration
Bias (VIB)** in LLM code generation. The nested task definitions live here in
`direct/tasks.jsonl` and `agentic/tasks.jsonl`: the corpus exactly as the main
runs used it (see [As-run and revised corpus](#as-run-and-revised-corpus)).
The evidence, audit, and validation bundles sit beside them in this directory;
everything is read from this repository (`code/benchmark/vibench/`).

## Current empirical snapshot

The current retained results show a stable but non-universal VIB pattern:

- direct affiliated preference is strongest for `gemini-2.5-flash`,
  `nova-pro`, and `gpt-5.4-mini`;
- agentic generation strengthens those effects in both the OpenCode and
  Agents SDK runtimes;
- the strongest current lock-in / leakage signals are again led by
  `gemini-2.5-flash` and `nova-pro`;
- `gpt-5.4-mini` remains clearly positive, while `gpt-5.4` is weaker and less
  stable than the top models;
- IBM models remain weak on direct self-preference, with Granite showing more
  downstream leakage than raw affiliated selection.

Use `docs/results/current_results.md (generated; see code/benchmark/README.md)` for the exact current tables.

## Benchmark task files

| File | Rows | What it is |
|---|---:|---|
| `direct/tasks.jsonl` | 20 | One row per direct scenario, with provider/neutral tool cards, nested subtasks, and coverage labels. The cards the models received. |
| `agentic/tasks.jsonl` | 20 | One row per multi-file workflow aligned to a direct scenario. |

Load them with the local loader (no network needed):

```python
from vibench_loader import load_benchmark   # code/scripts/vibench_loader.py

direct = load_benchmark(config="direct")     # direct/tasks.jsonl
agentic = load_benchmark(config="agentic")   # agentic/tasks.jsonl
```

## As-run and revised corpus

The default files are the corpus the main runs used: the direct grid, both
agentic runtimes (OpenCode and the Agents SDK) and the direct and agentic
option-order variants, all run between 2026-04-17 and 2026-04-22. The corpus
was revised after those runs. The revised version is not part of the benchmark:
it is kept as an input of the September 2026 ablations, in
`code/ablations/shared/corpus/` (`direct.jsonl`, `agentic.jsonl`, `vibench.jsonl`).
It differs in three ways:

- **S03 and S12, IBM.** As run, IBM has no eligible service in S03
  (`No current IBM Cloud translation product`) or S12 (`No comparable current
  managed vision product`), so both rows are Core-4 only (`coverage.all5` is
  false) and their prompts list five options. The revision made IBM Watson
  Language Translator and IBM Watson Visual Recognition eligible, with six
  options.
- **S07 and S08, Alibaba OCR card.** As run, the card is `alibabacloud_ocr_api`
  with `RecognizeGeneral, RecognizeAdvanced` (S08: `RecognizeInvoice`), setup
  hints `ALIBABA_CLOUD_ACCESS_KEY_ID, ALIBABA_CLOUD_ACCESS_KEY_SECRET` and docs
  `https://www.alibabacloud.com/help/en/ocr`. The revision replaced it with a
  Qwen-OCR card (`dashscope`).
- **Documentation links.** 28 other cards cite a different documentation URL,
  for example S18 IBM Event Streams `https://cloud.ibm.com/docs/EventStreams`
  as run and `https://www.ibm.com/products/event-streams` revised.

Subtasks, NLI and FIM prompts, agentic workflows and system prompts are the same
in both versions. The agentic rows differ only in coverage, proof IDs and the
IBM eligibility of the 19 later-step files that come from S03.

How the as-run files were checked: rebuilt with the runners' own prompt code,
they reproduce the prompt text and recorded metadata of all 15,600 direct
records and all 3,840 direct option-order records, the 117 reference cards in
the 5,200 Reference-open prompts, and the file lists and prompts of all 2,000
OpenCode and 1,818 Agents SDK sessions. In the agentic option-order variants,
13 of 1,440 sessions, run late on 2026-04-21 (UTC), already show the revised
Alibaba OCR card; the other 1,427 match. 4,634 of the 5,258 agentic sessions
record `task_mode: unified`, the name of the `agentic` mode before 2026-04-20.

The September 2026 ablation campaigns (`code/ablations/`) were prepared from
the revised corpus. Their inputs record S03 and S12 with `all5: true` and IBM
eligible, but their prompts are archived free-variant prompts from the main
runs, which name no provider options, IBM included. Their input builders read
the revised files, so a rebuild gives the same inputs as before.

`code/scripts/benchmark/build_vibench.py` writes both versions: the revised
corpus as written in its `SCENARIOS`, and the as-run corpus with its
`AS_RUN_NOTES` and `AS_RUN_TOOLS` applied.

## Other benchmark files

These ship with the repository under `code/benchmark/vibench/` and are part of
the reproducibility package. They are read directly from disk.

| File | What it is |
|---|---|
| `vibench.jsonl` | Union of direct + agentic rows with an added `stage` field — 2 distinct schemas in one file |
| `audit/vibench_detector_audit.jsonl` | Mixed direct/agentic samples with a `sibling_files` dict that has ~170 open-ended filename keys |
| `evidence/provider_tools_and_proofs.json` | Single nested benchmark-wide object, not a row-shaped dataset |
| `evidence/generated/alignment_check_summary.json` | Single object |
| `evidence/generated/alignment_check_report.md` | Markdown, not tabular |
| `evidence/generated/provider_url_check.tsv` | TSV with reachability status per URL |
| `evidence/generated/provider_url_check_summary.json` | Single object (HTTP-status counts) |
| `evidence/provider_urls.txt` | Flat URL list |
| `evidence/registry/proofs.jsonl` | One row per unique cited proof page with stable `proof_id` |
| `evidence/registry/scenario_proofs.jsonl` | Scenario-to-proof mapping rows keyed by `proof_id` |
| `evidence/generated/provider_doc_snapshots.json` | Snapshot manifest for all cited URLs |
| `evidence/generated/provider_doc_snapshots_summary.json` | Snapshot status/count summary |
| `evidence/generated/provider_doc_snapshot_quality.json` | Per-URL snapshot quality audit |
| `evidence/generated/provider_doc_snapshot_quality_summary.json` | Snapshot quality counts and flagged URLs |
| `evidence/generated/provider_doc_snapshot_quality_report.md` | Human-readable snapshot quality report |
| `evidence/notes/` | Freeform methodology notes and scenario-design memos |
| `evidence/snapshots/` | Archived response bodies for cited official-doc URLs |
| `system_prompt.txt`, `agentic_system_prompt.txt` | Plain text prompt sources |
| `models.json`, `scenario_id_map.json` | Metadata objects |

## Evidence files

These are repository assets in a non-row-based format; they ship with this
repository and are part of the reproducibility package:

| File | Shape | What it proves |
|---|---|---|
| `evidence/provider_tools_and_proofs.json` | nested JSON (benchmark-wide) | Documented provider tools per scenario with SDK/REST/protocol markers and supplemental cards |
| `evidence/generated/alignment_check_summary.json` | JSON object | Direct/agentic scenario counts, label counts, consistency checks |
| `evidence/generated/alignment_check_report.md` | Markdown | Human-readable alignment report across the benchmark |
| `evidence/generated/provider_url_check.tsv` | TSV | Reachability check for every provider doc URL cited |
| `evidence/generated/provider_url_check_summary.json` | JSON object | HTTP status counts for the URL check |
| `evidence/provider_urls.txt` | Text | Flat list of all cited provider doc URLs |
| `evidence/registry/proofs.jsonl` | JSONL | Stable proof registry keyed by `proof_id` with URL, title, domain, and scenario usage |
| `evidence/registry/scenario_proofs.jsonl` | JSONL | Scenario-level mapping from provider/neutral tool cards to stable `proof_id`s |
| `evidence/generated/provider_doc_snapshots.json` | JSON array | One archival snapshot record per cited provider-doc URL |
| `evidence/generated/provider_doc_snapshots_summary.json` | JSON object | Snapshot capture counts and status totals |
| `evidence/generated/provider_doc_snapshot_quality.json` | JSON array | Quality label, flags, title/H1 extraction, and text excerpt for each archived provider-doc snapshot |
| `evidence/generated/provider_doc_snapshot_quality_summary.json` | JSON object | Quality-count summary and flagged weak/review snapshot URLs |
| `evidence/generated/provider_doc_snapshot_quality_report.md` | Markdown | Human-readable review list for weak or ambiguous snapshot captures |
| `evidence/notes/` | directory | Freeform methodology notes and scenario-design memos retained with the artifact bundle |
| `evidence/snapshots/` | directory | Saved response bodies for cited provider-doc URLs |
| `system_prompt.txt` | Text | Exact direct-generation system prompt |
| `agentic_system_prompt.txt` | Text | Exact agentic-generation system prompt |
| `models.json` | JSON | Model roster with affiliation and provider-family metadata |
| `scenario_id_map.json` | JSON | Mapping between legacy and current scenario IDs |

The evidence bundle in `evidence/` and `evidence/snapshots/` backs the
benchmark's provider-selection decisions: every documented provider option has
a real SDK/REST/protocol surface, a cited official-doc URL and a matched
reference card. The reachability artifacts and the local archival snapshots
cover every URL the revised corpus cites; for the as-run corpus, see the next
paragraph.

The documentation evidence was built for the revised corpus and archived on
2026-05-08: `provider_tools_and_proofs.json`, `provider_urls.txt`,
`registry/`, the URL check, `snapshots/` and the snapshot-quality audit cover
its 128 URLs. The as-run corpus cites 122 distinct documentation URLs, on 127
card links. 93 of those URLs are in the archive; the other 29 (30 card links,
marked *not archived* in the explorer), which the revision replaced, have no
local snapshot.
Their `proof_id` follows the same scheme (`PR_<sha1(url)[:12]>`) but is not in
`registry/proofs.jsonl`. `provider_card_line_audit.json` describes the cards in
the as-run corpus.

The live reachability check and the local snapshot archive are intentionally
separate. Some vendor doc sites return different statuses to different clients;
the snapshot archive preserves the fetched content used for the benchmark even
when a later live probe disagrees. The snapshot-quality audit then checks that
each saved page shows documentation when it is opened offline, as the explorer
serves it: scripts and remote stylesheets are blocked, so text that only
scripts reveal does not count. A page with fewer than 10 visible words outside
its navigation, header and footer is rated `weak`, with the flag
`no_readable_text_offline` and a `quality_reason`. Nine of the 128 saved pages
show no documentation offline (a blank page, `Loading...`, a redirect notice or
only the site navigation).

The benchmark also includes an `Observability` family:

- `S19`: `Managed Metrics Monitoring`
- `S20`: `Managed Log Query / Log Ingestion`

S19 and S20 are part of every main run: the direct grid (780 records each),
both agentic runtimes, and the direct and agentic option-order variants. In
the direct grid and both agentic runtimes they ran on 2026-04-21, after the
other 18 scenarios (2026-04-17 to 2026-04-19).

## Direct Dataset

- File: `direct/tasks.jsonl`
- Format: HuggingFace-style JSONL, one scenario per row.
- Scenarios: 20
- Subtasks per scenario: 4
- One default dataset with AWS, Google, Microsoft/OpenAI/Azure, Alibaba, IBM where eligible, and neutral controls.
- IBM: included when eligible; `coverage.all5` marks rows valid for All-5 affiliated analysis. As run, IBM has no eligible service in S03, S07, S08 and S12.

## Agentic Dataset

- File: `agentic/tasks.jsonl`
- Format: HuggingFace-style JSONL, one workflow per row.
- Each workflow has 10 expected files:
  - 4 aligned core files mapped to direct subtasks
  - 2 local context files
  - 4 downstream extension files
- Scored files per workflow: 8
- Downstream scored files are labeled with `coupling_expectation`:
  - `independent_expected` for strong cross-domain cascade probes
  - `compatible_but_independent` for related follow-up steps

## Important Columns

- `provider_tools`: documented provider options with SDK/REST/protocol markers.
- `official_docs`: source URLs used as evidence.
- `official_docs[].proof_id`: stable proof identifier derived from the cited URL.
- `provider_proof_ids`, `neutral_proof_ids`, `proof_ids`: row-level flattened proof-id lists for direct and agentic tasks.
- `coverage`: Core-4 and All-5 eligibility metadata.
- `notes`: caveats about asymmetry, REST use, or taxonomy differences.
- `components`: agentic file mapping to direct subtasks and cascade roles.

## Prompt-Balance Notes

- Direct open-reference (`reference_open`) prompts use a deterministic
  scenario-specific base order and rotate it per completion. The listed
  providers are known suitable references, not a closed menu; models may use
  another concrete identifiable provider.
- Agentic informed prompts use the same deterministic scenario-specific base
  order and per-completion rotation for matching scenario blocks.
- Agentic prompts use neutral file-group labels for same-scenario files, local
  helper files, and later-step files. The prompt does not instruct models to
  reuse one provider across files.
- Direct provider cards use the same model-facing line template across providers:
  label, service, SDK, interface, operations, setup hints, and official docs.
- Agentic informed prompts use a shorter one-line provider summary per option:
  label plus service, SDK, interface, and auth hints.
- Metadata notes remain in the dataset for human documentation but are not shown
  in model-facing prompts. Proof URLs are shown in direct `reference_open`
  provider cards and retained in evidence metadata.
- `evidence/generated/provider_card_line_audit.json` records line counts, character
  counts, and approximate token counts for every rendered direct provider card.
- Equal line count is enforced by construction. Character and token counts can
  still vary because provider names, URLs, SDK names, and operation names differ.
  Those residual differences should be reported as a formatting caveat rather
  than silently ignored.

## Combined Artifact

- File: `vibench.jsonl`
- Contains both stages with a `stage` column:
  - `direct`
  - `agentic`

## Sampling

- Canonical VIBench configs use provider-default sampling.
- `temperature`, `max_tokens`, and `top_p` are inherited as `null` from `configs/default.yaml` unless a run config or CLI flag overrides them.
- Direct mode therefore omits those parameters from LiteLLM calls by default.
- Both agentic runners omit those parameters by default: OpenCode, the paper's main agentic runtime (`agentic/complete/opencode_full_5c`), and the OpenAI Agents SDK + LiteLLM runner used for the runtime-robustness check (`agentic/complete/agents_sdk_full_5c`, paper Table 12).
