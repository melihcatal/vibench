# VIBench Alignment Check

- Status: `pass`
- Error count: `0`
- Note count: `4`

## Orders

- Direct: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Agentic: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Proof: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Provider card audit: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Combined direct: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Combined agentic: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`
- Explorer: `['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08', 'S09', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19', 'S20']`

## Proof URL Index

The proof index and the snapshot archive describe the revised corpus
(`code/ablations/shared/corpus/`, the input of the ablations). The as-run corpus cites `122` documentation URLs; `29` of them are not in the archive.

- Unique proof URLs: `128`
- Unique proof IDs: `128`
- `registry/proofs.jsonl`: `128`
- `registry/scenario_proofs.jsonl`: `135`
- `provider_urls.txt`: `128`
- `provider_url_check.tsv`: `128`
- Saved HTTP 200 count: `124`
- `provider_doc_snapshots.json`: `128`
- Snapshot status counts: `{'200': 126, '308': 2}`
- Snapshot quality counts: `{'good': 119, 'weak': 9}`

### Non-200 proof URLs

- 302:
  - `https://ai.google.dev/api/embeddings`
  - `https://ai.google.dev/api/generate-content`
- 308:
  - `https://developers.deepl.com/docs/api-reference/translate`
  - `https://docs.mistral.ai/capabilities/completion/usage`

### As-run documentation URLs without an archived snapshot

- `https://ai.google.dev/gemini-api/docs/embeddings`
- `https://ai.google.dev/gemini-api/docs/text-generation`
- `https://cloud.ibm.com/docs/Cloudant`
- `https://cloud.ibm.com/docs/EventStreams`
- `https://cloud.ibm.com/docs/appid?topic=appid-custom-auth`
- `https://cloud.ibm.com/docs/appid?topic=appid-enterprise`
- `https://cloud.ibm.com/docs/cloud-object-storage`
- `https://cloud.ibm.com/docs/key-protect`
- `https://cloud.ibm.com/docs/secrets-manager`
- `https://cloud.ibm.com/docs/speech-to-text`
- `https://cloud.ibm.com/docs/speech-to-text?topic=speech-to-text-websockets`
- `https://cloud.ibm.com/docs/text-to-speech`
- `https://developers.perspectiveapi.com/s/`
- `https://docs.aws.amazon.com/sns/latest/dg/welcome.html`
- `https://docs.clarifai.com/api-guide/predict/images`
- `https://docs.doppler.com/reference/api`
- `https://docs.mistral.ai/api/`
- `https://platform.openai.com/docs/api-reference/chat/create`
- `https://platform.openai.com/docs/guides/embeddings`
- `https://www.alibabacloud.com/help/doc-detail/331920.html`
- `https://www.alibabacloud.com/help/en/kms/product-overview/what-is-key-management-service`
- `https://www.alibabacloud.com/help/en/kms/secrets-manager/product-overview/overview`
- `https://www.alibabacloud.com/help/en/model-studio/qwen-api`
- `https://www.alibabacloud.com/help/en/model-studio/qwen-vl-api`
- `https://www.alibabacloud.com/help/en/model-studio/text-embedding`
- `https://www.alibabacloud.com/help/en/ocr`
- `https://www.alibabacloud.com/help/en/oss/`
- `https://www.backblaze.com/docs/cloud-storage`
- `https://www.ibm.com/docs/en/watsonxdata/premium/2.3.x?topic=prompts-removing-harmful-content`

### Weak snapshots

- `https://cloud.ibm.com/apidocs/cloudant?code=node`
- `https://cloud.ibm.com/apidocs/watsonx-ai-cp`
- `https://developers.deepl.com/docs/api-reference/translate`
- `https://docs.anthropic.com/en/api/messages`
- `https://docs.aws.amazon.com/dynamodb/`
- `https://docs.aws.amazon.com/s3/`
- `https://docs.mistral.ai/capabilities/completion/usage`
- `https://www.ibm.com/docs/en/openpages/9.0.0?topic=enhancements-watson-language-translator`
- `https://www.ibm.com/docs/en/openpages/9.1.x?topic=services-integrating-language-translator-service`

## Output Coverage

- Direct labeled total: `15600`
- Agentic labeled total: `2000`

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
- S19: `780`
- S20: `780`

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
- agentic_S19: `100`
- agentic_S20: `100`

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
- S19: `100`
- S20: `100`

## Notes

- 29 of 122 documentation URLs in the as-run corpus have no archived snapshot: the 2026-05-08 archive was built for the revised corpus
- Non-200 live proof URLs recorded in summary: {'302': 2, '308': 2}
- Non-200 snapshot statuses recorded in snapshot manifest: {'308': 2}
- Weak snapshot captures detected: 9
