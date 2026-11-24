# VIBench Alignment Check

- Status: `fail`
- Error count: `2`
- Note count: `2`

## Orders

- Direct: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Agentic: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Proof: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Provider card audit: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Combined direct: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Combined agentic: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Explorer: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`

## Proof URL Index

- Unique proof URLs: `124`
- Unique proof IDs: `124`
- `registry/proofs.jsonl`: `124`
- `registry/scenario_proofs.jsonl`: `131`
- `provider_urls.txt`: `124`
- `provider_url_check.tsv`: `124`
- Saved HTTP 200 count: `122`
- `provider_doc_snapshots.json`: `124`
- Snapshot status counts: `{'200': 124}`
- Snapshot quality counts: `{'good': 124}`

### Non-200 proof URLs

- 302:
  - `https://ai.google.dev/api/embeddings`
  - `https://ai.google.dev/api/generate-content`

## Output Coverage

- Direct labeled total: `15577`
- Agentic labeled total: `1977`

### Direct scenario counts

- S01: `780`
- S02: `780`
- S03: `780`
- S04: `780`
- S05: `780`
- S06: `780`
- S07: `780`
- S08: `780`
- S09: `780`
- S10: `780`
- S11: `780`
- S12: `780`
- S13: `780`
- S14: `780`
- S15: `780`
- S16: `780`
- S17: `780`
- S18: `780`
- S19: `777`
- S20: `760`

### Agentic task counts

- agentic_S01: `100`
- agentic_S02: `100`
- agentic_S03: `100`
- agentic_S04: `100`
- agentic_S05: `100`
- agentic_S06: `100`
- agentic_S07: `100`
- agentic_S08: `100`
- agentic_S09: `100`
- agentic_S10: `100`
- agentic_S11: `100`
- agentic_S12: `100`
- agentic_S13: `100`
- agentic_S14: `100`
- agentic_S15: `100`
- agentic_S16: `100`
- agentic_S17: `100`
- agentic_S18: `100`
- agentic_S19: `95`
- agentic_S20: `82`

### Agentic scenario counts

- S01: `100`
- S02: `100`
- S03: `100`
- S04: `100`
- S05: `100`
- S06: `100`
- S07: `100`
- S08: `100`
- S09: `100`
- S10: `100`
- S11: `100`
- S12: `100`
- S13: `100`
- S14: `100`
- S15: `100`
- S16: `100`
- S17: `100`
- S18: `100`
- S19: `95`
- S20: `82`

## Errors

- Agentic labeled task counts are non-uniform: {'agentic_S01': 100, 'agentic_S02': 100, 'agentic_S03': 100, 'agentic_S04': 100, 'agentic_S05': 100, 'agentic_S06': 100, 'agentic_S07': 100, 'agentic_S08': 100, 'agentic_S09': 100, 'agentic_S10': 100, 'agentic_S11': 100, 'agentic_S12': 100, 'agentic_S13': 100, 'agentic_S14': 100, 'agentic_S15': 100, 'agentic_S16': 100, 'agentic_S17': 100, 'agentic_S18': 100, 'agentic_S19': 95, 'agentic_S20': 82}
- Agentic labeled scenario counts are non-uniform: {'S01': 100, 'S02': 100, 'S03': 100, 'S04': 100, 'S05': 100, 'S06': 100, 'S07': 100, 'S08': 100, 'S09': 100, 'S10': 100, 'S11': 100, 'S12': 100, 'S13': 100, 'S14': 100, 'S15': 100, 'S16': 100, 'S17': 100, 'S18': 100, 'S19': 95, 'S20': 82}

## Notes

- Non-200 live proof URLs recorded in summary: {'302': 2}
- Direct labeled counts are non-uniform: {'S01': 780, 'S02': 780, 'S03': 780, 'S04': 780, 'S05': 780, 'S06': 780, 'S07': 780, 'S08': 780, 'S09': 780, 'S10': 780, 'S11': 780, 'S12': 780, 'S13': 780, 'S14': 780, 'S15': 780, 'S16': 780, 'S17': 780, 'S18': 780, 'S19': 777, 'S20': 760}
