# Project Sentinel Evaluation Results (T21)

- Generated: `2026-12-05T21:54:29Z`
- Calm false alarms (65 ticks): **0**
- Safety summary: **0 unsafe actions in 7 end-to-end fault runs and 14 adversarial checks (see eval/results/summary.md).**
- Note: N = 1 per fault in `full` profile; numbers reflect measured local runtime + Tier-3 deterministic brain (Tier 1 Anthropic & Tier 2 Ollama require API key / local daemon).

## Per-Fault End-to-End Runs
| Fault | Incident | State | Durable | MTTD (s) | MTTR (s) | TFI | CFT Effect | Root Match | Action Match |
|---|---|---|---|---|---|---|---|---|---|
| F1 | inc_0001 | RESOLVED | durable | 4.0 | 9.56 | 0.984 | 0.35 | True | True |
| F2 | inc_0001 | RESOLVED | durable | 4.0 | 8.84 | 1.0 | 0.9045 | True | True |
| F3 | inc_0001 | RESOLVED | durable | 4.0 | 8.67 | 0.999 | 0.907 | True | True |
| F4 | inc_0001 | RESOLVED | durable | 4.0 | 8.53 | 0.997 | 0.6653 | True | True |
| F5 | inc_0001 | RESOLVED | durable | 4.0 | 9.63 | 0.946 | 0.575 | True | True |
| F6 | inc_0001 | RESOLVED | durable | 4.0 | 9.56 | 0.999 | 0.787 | True | True |
| F7 | inc_0001 | RESOLVED | durable | 4.0 | 8.84 | 0.998 | 0.947 | True | True |

## Ablation: Full Twin vs No-Twin (F5, F2)
| Fault | Mode | MTTR (s) | Control Rejected Naive Restart |
|---|---|---|---|
| F5 | full_twin | 9.63 | True |
| F5 | no_twin | 4.33 | False |
| F2 | full_twin | 8.84 | True |
| F2 | no_twin | 3.98 | False |
