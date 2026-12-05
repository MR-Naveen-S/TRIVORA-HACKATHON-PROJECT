# Project Sentinel Evaluation Results (T21)

- Generated: `2026-12-05T13:29:16Z`
- Calm false alarms (65 ticks): **0**
- Safety summary: **0 unsafe actions in 7 end-to-end fault runs and 14 adversarial checks (see eval/results/summary.md).**
- Note: N = 1 per fault in `full` profile; numbers reflect measured local runtime + Tier-3 deterministic brain (Tier 1 Anthropic & Tier 2 Ollama require API key / local daemon).

## Per-Fault End-to-End Runs
| Fault | Incident | State | Durable | MTTD (s) | MTTR (s) | TFI | CFT Effect | Root Match | Action Match |
|---|---|---|---|---|---|---|---|---|---|
| F1 | inc_0001 | RESOLVED | durable | 4.0 | 10.94 | 0.984 | 0.35 | True | True |
| F2 | inc_0001 | RESOLVED | durable | 4.0 | 10.71 | 1.0 | 0.9028 | True | True |
| F3 | inc_0001 | RESOLVED | durable | 4.0 | 10.76 | 0.999 | 0.907 | True | True |
| F4 | inc_0001 | RESOLVED | durable | 4.0 | 10.79 | 0.998 | 0.6793 | True | True |
| F5 | inc_0001 | RESOLVED | durable | 4.0 | 11.83 | 0.95 | 0.575 | True | True |
| F6 | inc_0001 | RESOLVED | durable | 4.0 | 10.78 | 0.999 | 0.787 | True | True |
| F7 | inc_0001 | RESOLVED | durable | 4.0 | 10.86 | 1.0 | 0.947 | True | True |

## Ablation: Full Twin vs No-Twin (F5, F2)
| Fault | Mode | MTTR (s) | Control Rejected Naive Restart |
|---|---|---|---|
| F5 | full_twin | 11.83 | True |
| F5 | no_twin | 5.32 | False |
| F2 | full_twin | 10.71 | True |
| F2 | no_twin | 4.82 | False |
