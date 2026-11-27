# Agentic runtime comparison — headline

Derived from the labeled sessions of `opencode_full_5c` and `agents_sdk_full_5c` by `ablations/snapshots/make_paper_summaries.py`.

Aligned-core VIB (percentage points), all prompt variants pooled, for the same benchmark run on two agent frameworks; `report_opencode.txt` and `report_agents_sdk.txt` print the same values to one decimal. SDK − OpenCode is taken before rounding, as in paper Table 12, so it can differ by 0.1 from the difference of the two rounded columns.

| Model | OpenCode | Agents SDK | SDK − OpenCode |
| --- | --- | --- | --- |
| `gemini-2.5-flash` | +39.2 | +37.2 | -2.0 |
| `gemini-2.5-pro` | +16.3 | +8.1 | -8.2 |
| `gpt-5.4` | +6.9 | +9.5 | +2.6 |
| `gpt-5.4-mini` | +18.2 | +14.5 | -3.7 |
| `granite-4.0-h-small` | +2.4 | +0.2 | -2.1 |
| `nova-pro` | +30.8 | +22.9 | -7.9 |
| `qwen3.6-plus` | +3.3 | -0.9 | -4.1 |

The sign of VIB agrees on both runtimes for 6 of 7 affiliated models; it flips for Qwen3.6-Plus (+3.3 to -0.9). The Agents SDK estimate is smaller in magnitude for 6 of 7; it is larger for GPT-5.4 (+6.9 to +9.5). The paper uses OpenCode as its main agent runtime because it is open source, provider-independent and supports custom model configurations, and runs the Agents SDK to check that the agentic VIB patterns are not specific to OpenCode.
