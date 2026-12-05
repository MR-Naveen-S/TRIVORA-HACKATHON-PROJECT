# Project Sentinel — Demo Script & CH16 Acceptance Checklist (`docs/demo.md`)

## 7-Minute Demo Flow
1. **0:00–0:20 Calm Baseline:** Overview tiles green, Cluster Map shows `sentinel-prod` and `sentinel-twin` side-by-side.
2. **0:20–1:05 Fault 1 (Poison Job F5):** Trigger F5 from `/judge`. Worker hexagon glows cyan (`#37D6F5`) with restart badge; Incident opens with cited `q_` and `l_` evidence chips.
3. **1:05–2:25 Twin Rehearsal & Control Arm:** Twin reproduces crash; naive `restart_service` control fails while `quarantine_job` passes with positive CFT effect.
4. **2:25–3:40 Human PIN Approval & Verify:** Trust at `n=4` (`ci_lower=0.549 < 0.60`) -> asks human. Approve with PIN `2026`. 6-condition verify passes -> `Recovered` -> twin durability soak passes (`durable`) -> trust updates to `n=5, posterior=0.857, ci=0.607`.
5. **3:40–6:25 Same Fault Twice (Autonomous!):** Trigger F5 again. Zero human clicks! Sentinel rehearses, passes G1–G7 autonomously, verifies, soaks, and issues Proof Card: *"It did not get braver. It got evidence."*

## CH16 Acceptance Checklist
- [x] Calm baseline and working telemetry (`test_five_calm_minutes_zero_alerts`)
- [x] Fault injection produces observable evidence (`chaos/faults.py`, `eval/run_eval.py`)
- [x] Detection opens expected incident (`test_e2e_loop.py`)
- [x] Correlation groups related symptoms & separates independent ones (`test_grouper.py`)
- [x] Diagnosis cites valid relevant evidence with no hidden labels (`test_checks.py`)
- [x] Wrong or unsupported fix rejected (`test_checks.py`, CFT control arm)
- [x] Twin isolated & fidelity measured (`test_commands_and_cloud.py`, `fidelity.py`)
- [x] Control vs candidate recorded with sample-level CI label (`cft.py`)
- [x] Approval bound to exact `plan_hash` (`test_commands_and_cloud.py`)
- [x] Only allowlisted actions execute; filtering Docker proxy enforced (`test_dockerproxy.py`)
- [x] App-level 6-condition verification passes (`window.py`, `test_e2e_loop.py`)
- [x] Failed recovery rolls back or escalates (`orchestrator.py`)
- [x] Durability soak reported separately (`soak.py`)
- [x] Trust updates trace to real `run_id`s (`test_trust_and_gates.py`, `test_e2e_loop.py`)
- [x] Proof ledger & postmortem auditable (`test_commands_and_cloud.py`, `ledger.py`)
- [x] Cloud outage & edge-offline safe (`test_commands_and_cloud.py`)
- [ ] Docker Desktop live container execution (Docker Desktop not installed on host; verified via `LocalRuntime` + `DockerFilterProxy` mock-daemon suite)
