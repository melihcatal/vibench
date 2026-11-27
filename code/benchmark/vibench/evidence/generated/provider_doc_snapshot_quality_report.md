# Provider Doc Snapshot Quality

- Snapshot count: `128`
- Quality counts: `{'good': 119, 'weak': 9}`
- Weak count: `9`
- Review count: `0`

Text is counted as a reader sees it offline (scripts and remote styles blocked);
a page with fewer than 10 visible content words is flagged `no_readable_text_offline`.

## Weak Snapshots

- `023` `cloud.ibm.com`: `Cloudant | IBM Cloud API Docs` | No readable text offline: the saved page shows only its site navigation. | visible words=21 (source 31) | flags=['no_readable_text_offline', 'missing_h1', 'minimal_visible_text'] | `https://cloud.ibm.com/apidocs/cloudant?code=node`
- `024` `cloud.ibm.com`: `watsonx.ai | IBM Cloud API Docs` | No readable text offline: the saved page shows only its site navigation. | visible words=21 (source 31) | flags=['no_readable_text_offline', 'missing_h1', 'minimal_visible_text', 'redirected_snapshot'] | `https://cloud.ibm.com/apidocs/watsonx-ai-cp`
- `029` `developers.deepl.com`: `NO TITLE` | No readable text offline: the saved response is an HTTP 308 redirect. | visible words=0 (source 0) | flags=['no_readable_text_offline', 'missing_title', 'missing_h1', 'minimal_visible_text', 'low_url_token_overlap', 'non_200_status:308'] | `https://developers.deepl.com/docs/api-reference/translate`
- `034` `docs.anthropic.com`: `Messages - Claude API Reference` | No readable text offline: the saved page shows only “Loading...”. | visible words=1 (source 151) | flags=['no_readable_text_offline', 'missing_h1', 'minimal_visible_text', 'redirected_snapshot'] | `https://docs.anthropic.com/en/api/messages`
- `045` `docs.aws.amazon.com`: `Amazon DynamoDB Documentation` | No readable text offline: the saved page is blank without its scripts. | visible words=0 (source 265) | flags=['no_readable_text_offline', 'minimal_visible_text', 'embedded_title'] | `https://docs.aws.amazon.com/dynamodb/`
- `049` `docs.aws.amazon.com`: `Amazon Simple Storage Service Documentation` | No readable text offline: the saved page is blank without its scripts. | visible words=0 (source 300) | flags=['no_readable_text_offline', 'minimal_visible_text', 'low_url_token_overlap', 'embedded_title'] | `https://docs.aws.amazon.com/s3/`
- `067` `docs.mistral.ai`: `NO TITLE` | No readable text offline: the saved response is an HTTP 308 redirect. | visible words=7 (source 7) | flags=['no_readable_text_offline', 'missing_title', 'minimal_visible_text', 'low_url_token_overlap', 'non_200_status:308', 'failure_phrase:redirecting'] | `https://docs.mistral.ai/capabilities/completion/usage`
- `115` `www.ibm.com`: `IBM Documentation` | No readable text offline: the saved page is blank without its scripts. | visible words=0 (source 2) | flags=['no_readable_text_offline', 'generic_title', 'missing_h1', 'minimal_visible_text', 'low_url_token_overlap'] | `https://www.ibm.com/docs/en/openpages/9.0.0?topic=enhancements-watson-language-translator`
- `116` `www.ibm.com`: `IBM Documentation` | No readable text offline: the saved page is blank without its scripts. | visible words=0 (source 2) | flags=['no_readable_text_offline', 'generic_title', 'missing_h1', 'minimal_visible_text', 'low_url_token_overlap'] | `https://www.ibm.com/docs/en/openpages/9.1.x?topic=services-integrating-language-translator-service`

## Review Snapshots

- None
