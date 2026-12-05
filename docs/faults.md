# Project Sentinel — Fault Catalog & Test Records (`docs/faults.md`)

| Id | Fault | Injected By | Correct Fix | Risk | Auto? | Required Metric & Verify Threshold |
|---|---|---|---|---|---|---|
| **F1** | Memory leak | `cache_unbounded=true` | `set_flag cache_unbounded=false` | medium | no | `api_mem_mb`: slope `< 0.5%/s`, mem `<= 1.2x` baseline |
| **F2** | Bad deploy | `api` image `v2` | `rollback_image tag=v1` | medium | no | `error_rate`: `<= 2%`, journey pass |
| **F3** | Pool starved | `DB_POOL=1` | `set_config DB_POOL=10` | medium | no | `p95_ms`: `<= 1.5x` baseline, `db_connections > 1` |
| **F4** | Slow query | Drop `idx_orders_user_id` | `create_index idx_orders_user_id` | medium | no | `p95_ms`: `<= 1.5x` baseline, db cpu normal |
| **F5** | Poison job | Crashing job row | `quarantine_job key=<id>` | low | **yes (after n=5)** | `worker_restarts`: 0 delta, queue draining, `created == processed + quarantined + pending` |
| **F6** | Traffic spike | Load `x5` | `scale_api replicas=3` | low | no (blast ≈ 1.0) | `p95_ms`: `<= 1.5x` baseline at `x5` load |
| **F7** | DB down | Stop `db` | `start_service db` | low | no (no control, human) | `db_up == 1`, `error_rate <= 2%`, queue drains |

Plus `replay_job` (high risk, human only, only after `RESOLVED` per D18).
