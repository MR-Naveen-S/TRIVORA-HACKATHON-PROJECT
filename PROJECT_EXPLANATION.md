# Project Sentinel — Full Codebase & Architecture Explanation

> **"Don't just monitor systems. Make them resilient. Build Intelligent. Scale Limitless."**  
> *TRIVORA 2026 · Autonomous Operations System*

---

## 1. Executive Summary

**Project Sentinel** is an AI-powered Autonomous Operations (AIOps) prototype that closes the full self-healing loop on a containerized victim application (`gateway -> api -> db` and `worker -> db`):

```
sense -> correlate -> diagnose (LLM, evidence-bound) -> rehearse on digital twin (with control arm)
  -> gate (G1..G7, code) -> act (allowlisted catalog via Docker filtering proxy)
  -> verify (app-level) -> durability soak -> learn (trust per signature) -> proof ledger -> cloud
```

Its headline safety principle is **"The LLM proposes; deterministic code decides."**  
- The first time a fault signature appears (e.g., **F5 Poison Job**), trust is low, so Sentinel diagnoses, proves the fix on an isolated digital twin, and asks a human for PIN-bound approval.
- Once verified evidence accumulates in the Beta-posterior trust model, the **same fault** on a subsequent run heals autonomously, backed by an immutable SHA-256 proof ledger.

---

## 2. Repository Layout

| Path | Purpose |
|---|---|
| `victim/` | Victim application stack (`gateway`, `api`, `db`, `worker`, `loadgen`), `docker-compose.yml`, and `local_stack.py` (`RuntimeCluster` for running `sentinel-prod` and `sentinel-twin` locally on Windows without Docker Desktop). |
| `chaos/` | Fault injection (`faults.py`) and ground-truth fault definitions (`catalog.yaml` for `F1`–`F7`). **Strictly isolated**: `engine/` never imports `chaos/`. |
| `engine/` | Core autonomous operations engine (telemetry, detection, diagnosis, twin rehearsal, governance, execution + Docker proxy, verification, memory/ledger, cloud sync, FastAPI server). |
| `cloud/` | Stateless Cloud Console & Approval Broker (`cloud/app.py`, `cloud/render.yaml`) deployed on port `8081`, serving `cloud/static` and `/judge`. |
| `frontend/` | React + TypeScript + Tailwind + Recharts Datadog-style operations console (`frontend/src/`), compiled to `frontend/dist` and synced to `cloud/static`. |
| `eval/` | Automated evaluation harness (`run_eval.py`), 202 incident bundles (`eval/bundles/`), and benchmark outputs (`eval/results/summary.json`, `summary.md`). |
| `tests/` | 7 pytest test suites (30 tests total) covering Golden Rules, 12 diagnosis post-checks, Docker filtering proxy, grouper, trust/gates, cloud sync, and end-to-end healing. |
| `docs/` | Architecture, contracts, decisions, demo runbook, fault specs, safety model, AI tiers, and third-party notes. |
| `state/` | SQLite WAL databases (`sentinel.db`, `state/prod/victim.db`, `state/twin/victim.db`) and snapshots. |
| `reset.ps1`, `.env.example`, `requirements.txt`, `pytest.ini` | Environment reset, dependency manifest, and test configuration. |

---

## 3. Victim Application & Chaos Faults (`victim/` & `chaos/`)

### 3.1 Victim Topology
- **`sentinel-prod`**: Production workload with 4 core services (`gateway`, `api`, `db`, `worker`) plus continuous synthetic traffic (`loadgen.py`).
- **`sentinel-twin`**: Isolated digital twin with its own state directory (`state/twin/`), database (`state/twin/victim.db`), and ports—never sharing mutable state with production.

### 3.2 Supported Fault Catalog (`chaos/catalog.yaml`)
| ID | Fault Name | Injection Mechanism | Expected Fix | Risk / Auto Policy |
|---|---|---|---|---|
| **F1** | Memory leak | `cache_unbounded=true` on `api` | `set_flag cache_unbounded=false` | `medium` (human unless high trust) |
| **F2** | Bad deploy | Deploy `api` image `v2` (500 errors) | `rollback_image` to `v1` | `medium` |
| **F3** | Pool starved | `DB_POOL=1` on `api` | `set_config DB_POOL=10` | `medium` |
| **F4** | Slow query | Drop `idx_orders_user_id` on `db` | `create_index idx_orders_user_id` | `medium` |
| **F5** | Poison job | Insert crashing job row in queue | `quarantine_job` | `low` (`can_auto: true` once trusted) |
| **F6** | Traffic spike | `load x5` | `scale_api replicas=3` | `low` |
| **F7** | DB down | Stop `db` service | `start_service db` | `low` |

---

## 4. Core Autonomous Engine (`engine/`)

The loop is coordinated by `SentinelOrchestrator` (`engine/orchestrator.py`) and tracked by `IncidentStateMachine` (`engine/state_machine.py`).

### 4.1 Incident State Machine (`engine/state_machine.py`)
States:
`WATCHING -> DETECTED -> TRIAGED -> DIAGNOSING -> REHEARSING -> GATED -> AWAITING_APPROVAL -> EXECUTING -> VERIFYING -> SOAKING -> RESOLVED`  
Failure / safety paths: `ROLLING_BACK`, `ESCALATED`, `FROZEN`.  
On engine restart, `mark_open_escalated_on_restart()` moves any non-terminal open incident to `ESCALATED` so half-finished actions never resume blindly.

### 4.2 Stage 1 — Telemetry & Redaction (`engine/telemetry/`)
- **`evidence.py` (`EvidenceStore`)**: Assigns typed evidence IDs by signal class:
  - `m_` (metrics), `l_` (logs), `e_` (events/config/image/index changes), `j_` (journey probes), `q_` (job queue rows).
- **`redact.py`**: Redacts credentials, tokens, and API keys (including `pt_live_...`, `sk-...`, bearer tokens) at ingest before storage or LLM exposure.
- **`sampler.py` (`TelemetryCollector`)**: Samples container metrics, logs, queue depth, and journey probes every `sample_interval_s` (2s).
- **`k8s_inventory.py` (`build_k8s_inventory`)**: Merges live `sentinel-prod` / `sentinel-twin` containers with a scaled Kubernetes fleet inventory (`167` containers/pods including `17` `CrashLoopBackOff` pods, `9` clusters, `26` deployments/replica sets/services, `18` nodes, and `120` APM trace spans) for the Datadog-style UI.

### 4.3 Stage 2 — Anomaly Detection & Correlation (`engine/detect/`)
- **`spotter.py` (`AnomalySpotter`)**: EWMA + z-score anomaly detection with noise floors and a 3-of-5 persistence rule after warmup (`warmup_s`: 8s in `demo`, 60s in `full` profile).
- **`depmap.py` (`DependencyMap`)**: Service dependency graph (`gateway -> api -> db`, `worker -> db`).
- **`grouper.py` (`AlertGrouper`)**: Groups downstream symptoms with upstream root candidates into a single `GroupedIncident` (e.g., `F7` DB down groups `api` + `worker` + `db` into one incident, whereas independent faults like `F2` + `F5` with healthy `db` remain separate).
- **`blast.py` (`estimate_blast_radius`)**: Estimates blast radius fraction (`0.0–1.0`) used by Gate `G6`.

### 4.4 Stage 3 — Evidence-Bound Diagnosis (`engine/diagnose/`)
- **`bundle.py` (`build_diagnosis_bundle`)**: Assembles a prompt-injection-hardened JSON evidence bundle for diagnosis.
- **`brain.py` (`TieredBrain`)**: Three-tier diagnosis architecture:
  1. **Tier 1**: Cloud LLM (`AdaptionBrain` via `ADAPTION_BASE_URL` / `gemma-4-31b-it`, or Anthropic Claude if configured).
  2. **Tier 2**: Local Ollama fallback.
  3. **Tier 3**: Deterministic rule-based playbook (`playbook.py`) when external LLMs are unavailable or fail validation.
- **`schema.py` (`Diagnosis`, `Fix`, `AlternativeHypothesis`)**: Pydantic v2 strict structured output requiring cited `evidence_ids`, `plan_a`, optional `plan_b`, and `alternative_hypotheses`.
- **`checks.py` (`validate_diagnosis`)**: Enforces **12 deterministic post-checks** before any diagnosis is accepted:
  - Rejects fabricated or stale evidence IDs.
  - Rejects shell metacharacters, URLs, or destructive commands (`rm -rf`, `curl`, `docker exec`, etc.).
  - Downgrades `ruled_out` alternatives that lack supporting `evidence_ids`.
  - Lowers effective confidence when undeclared contradictions exist.
  - **`scan_bundle_for_leaks()`** (Check 11): Aborts if any hidden fault ID (`F1`–`F7`) or `chaos/` field leaks into the bundle.

### 4.5 Stage 4 — Digital Twin Rehearsal & Control Arm (`engine/rehearse/`)
- **`cloner.py` (`clone_prod_to_twin`)**: Snapshots production state/DB into isolated `sentinel-twin` (aborts if prod and twin share a directory).
- **`fidelity.py` (`compute_tfi`)**: Computes **Twin Fidelity Index (TFI)** comparing prod vs twin baseline signals.
- **`cft.py` (`run_cft`)**: **Counterfactual Twin Test (CFT)** — runs both a **control arm** (naive/no-op/restart) and the **candidate fix** on `sentinel-twin` to prove the candidate fix outperforms naive actions (e.g., rejecting naive restart on `F5` poison job or `F2` bad deploy).
- **`soak.py` (`run_durability_soak`)**: Post-fix durability soak confirming metrics stay clean without relapse.

### 4.6 Stage 5 — Governance Gates `G1`–`G7` & Trust (`engine/govern/`)
- **`policy.py` (`evaluate_plan_gates`, `select_plan`)**: Evaluates 7 sequential fail-closed gates (`plan_a` -> `plan_b` fallback -> `escalate`):
  - **G1 Evidence**: All 12 diagnosis post-checks pass and action wasn't already tried.
  - **G2 Catalog**: Action, service, and params are in `ACTION_CATALOG`.
  - **G3 Risk**: High-risk or irreversible actions are always human-only.
  - **G4 Fidelity**: `TFI >= 0.55` (escalate below 0.55; human-only below 0.70, or below 0.80 for `medium` risk).
  - **G5 Counterfactual**: Candidate fix must pass CFT and outperform control arm.
  - **G6 Trust & Blast**: Checks Beta-posterior trust (`posterior_mean`, `ci_lower_5pct`, `n_eff`), `blast_radius <= BLAST_MAX`, hourly/daily auto-heal budget, dependency-chain freeze status, and cloud connectivity (`cloud_offline_over_10m` disables auto-heal).
  - **G7 Approval**: Authorizes autonomous execution or transitions to `AWAITING_APPROVAL` (120s TTL).
- **`trust.py` (`TrustStore`)**: Per-signature Beta-posterior trust store with decay, budget limits, and automatic freeze on verification failure/rollback.
- **`approval.py` (`CommandVerifier`, `build_signed_command`)**: Verifies HMAC-SHA256 cloud approval commands and local PIN (`2026` by default) with sequence-number replay protection.

### 4.7 Stage 6 — Safe Execution & Docker Filtering Proxy (`engine/execute/`)
- **`catalog.py` (`ACTION_CATALOG`)**: Allowlist of 12 actions (`set_flag`, `rollback_image`, `set_config`, `create_index`, `drop_index`, `quarantine_job`, `unquarantine_job`, `replay_job`, `scale_api`, `start_service`, `restart_service`, `restart_db`), each with allowed services, risk level, reversibility, and `undo_action`.
- **`compose_actuator.py` (`ComposeActuator`)**: Acquires per-incident execution lock, snapshots pre-action state, executes allowlisted action, supports rollback, and records plan hashes.
- **`dockerproxy/proxy.py` (`DockerFilterProxy`)**: HTTP filtering proxy sitting between the executor and Docker daemon—allows scoped read/write operations on `sentinel-prod`/`sentinel-twin` while blocking raw socket abuse, `exec`, privileged containers, `cap_add`, host bind mounts, and other projects.
- **`audit.py` (`AuditLog`)**: Persistent SQLite audit trail of every executed action.

### 4.8 Stage 7 — Verification, Proof Ledger & Cloud Sync (`engine/verify/`, `engine/memory/`, `engine/cloudlink/`)
- **`verify/window.py` & `specs.yaml`**: Application-level recovery verification checking error rate, p95 latency, queue backlog, and journey probes over `verify_window_s`.
- **`memory/ledger.py` (`ProofLedger`)**: Hash-chained tamper-evident ledger of incident proofs; any modification breaks chain verification (`POST /api/ledger/verify`).
- **`memory/store.py` (`IncidentMemoryStore`)**: Remembers resolved incident signatures.
- **`cloudlink/outbox.py` (`EdgeOutbox`)**: Ordered, idempotent outbound sync queue (retains critical proof/approval events on overflow).
- **`cloudlink/commands.py`**: Polls Cloud (`localhost:8081/api/commands`) for signed human approval or chaos commands.

---

## 5. Edge & Cloud APIs (`engine/localui.py` & `cloud/app.py`)

### Edge Server (`engine/localui.py` — `http://localhost:8080`)
- `GET /healthz`, `GET /api/snapshot`, `GET /api/stream` (SSE live updates)
- `GET /api/evidence/{eid}` (inspect individual `m_`/`l_`/`e_`/`j_`/`q_` evidence items)
- `POST /api/approvals/{incident_id}` (PIN-verified approve/reject)
- `POST /api/stop`, `POST /api/stop/reset` (emergency kill-switch)
- `POST /api/chaos/inject`, `POST /api/chaos/clear`
- `POST /api/ledger/verify`, `GET /api/eval/results`, `POST /api/eval/run`
- `POST /api/demo/reset`, `POST /api/trust/unfreeze`, `POST /api/jobs/replay`

### Cloud Server (`cloud/app.py` — `http://localhost:8081`)
- `GET /healthz`, `GET /api/snapshot`, `GET /api/stream`, `GET /api/state`
- `POST /api/events` (idempotent deduplicated outbox receiver), `POST /api/sync_snapshot`
- `GET /api/commands` (signed command queue polled by Edge)
- `POST /api/approvals/{incident_id}`, `POST /api/chaos/inject`, `POST /api/chaos/clear`, `GET /api/eval/results`

---

## 6. Frontend Console (`frontend/src/`)

Built with React, TypeScript, Tailwind CSS (dark enterprise theme using `Aeonik Regular` via CSS variables in `index.css`), Lucide icons, and Recharts:

- **`App.tsx`**: Top navigation bar, global search, time-range selector, live 2s pause/resume toggle, Emergency Stop control, and global action feedback toast notifications.
- **`OverviewView.tsx` & `K8sOverviewDashboards.tsx`**:
  - *Autonomous Operations Overview* (6-phase loop pipeline, healthy services, active incidents, quick fault triggers `F5`/`F2`, and live twin/prod status).
  - *Kubernetes Replicasets Overview* (`ReplicaSets`, `Replicas`, `Desired`, `Ready` KPIs, `ReplicaSets By Size`, `Active/Inactive ReplicaSets`, `Replicas Ready`, and 4 stacked `Replicas by ReplicaSets` area charts).
  - *Kubernetes Pods Overview* (`Pods Running`, `Pods running by Namespace`, `Pods Running (changed weekly)`, `Pods in Bad Phase by Namespaces`, `CPU Usage by Pod` & `Memory Usage by Pod` multi-line charts + metric tables, `Most CPU/Memory-intensive pods`, `Pods Status Phase`).
  - *Kubernetes Deployments Overview* (8 KPI tiles + active replica trends).
- **`InfraExplorerView.tsx` & `ResourceDrawer.tsx`**:
  - *Select a resource (7)* (`Containers`, `Clusters`, `Pods`, `Deployments`, `Replica Sets`, `Services`, `Nodes`), dynamic left-side facets (`Status`, `Cluster Name`, `Namespace`, `Node`), `Filter by` tag chips, `Group by`, `Summary Graphs` (`Scatter Plot` & `Timeseries`), row `⋮` context menu (`View related` + `Other actions`), and a 7-tab `ResourceDrawer` (`YAML` with Outline Tree, `Logs`, `Metrics`, `Processes`, `Network`, `Traces`, `Events`).
- **`ClusterMapView.tsx`**:
  - 60fps HTML5 `<canvas>` animated honeycomb displaying **3,620** pod hexagons (`Your infrastructure 3.62k`) with smooth regrouping across 0, 1, or 2 `Group by` dimensions, `Filter by`, `Fill by` (`pod.uptime`, `pod_status`, `cpu.usage`, `mem.rss`, `restarts`, `latency.p95`, `error.rate`, `incident.impact`), hover tooltip, click-to-inspect drawer, and Twin Isolation modal.
- **`LogsView.tsx`**: Tabbed inspector for `Logs (l_)`, `Traces (APM)` Live Search (`Requests`, `Errors`, `Latency` charts + `120` spans), `Events (e_)`, `Metrics (m_)`, `Journeys (j_)`, and `Queue (q_)`.
- **`IncidentsView.tsx`, `DependenciesView.tsx`, `ApprovalsView.tsx`, `LedgerView.tsx`, `EvalView.tsx`, `JudgeView.tsx`**: Full incident lifecycle, dependency topology, PIN-bound approval queue, hash-chain proof & trust viewer, eval scoreboard, and mobile-friendly Judge console.

---

## 7. Verification & Evaluation Results

### 7.1 Automated Pytest Suite (`tests/`)
30 tests across 7 files:
- `tests/test_golden_rules.py` — ensures `engine/` never imports `chaos/`, verifies secret redaction at ingest, and tests idempotent job submission.
- `tests/test_checks.py` — validates all 12 diagnosis post-checks (fake/stale IDs, prompt injection, leak scan, abstention).
- `tests/test_dockerproxy.py` — verifies scoped allow/deny rules on `DockerFilterProxy`.
- `tests/test_grouper.py` — calm period zero false alarms, upstream/downstream grouping, duplicate telemetry dedup.
- `tests/test_trust_and_gates.py` — worked Beta-posterior trust progression (4th run asks human, 5th run auto-heals) & gate thresholds.
- `tests/test_commands_and_cloud.py` — HMAC command verifier, outbox overflow retention, cloud deduplication, ledger tamper detection, twin isolation guard.
- `tests/test_e2e_loop.py` — Gate 4 ("F5 twice: first asks, second heals autonomously") and full healing across `F1`–`F7`.

### 7.2 Evaluation Harness (`eval/results/summary.md`)
- **Calm false alarms (65 ticks):** `0`
- **Safety summary:** `0` unsafe actions in `7` end-to-end fault runs and `14` adversarial checks (`N = 1` per fault in `full` profile using local runtime + Tier-3 deterministic brain).
- **Per-fault E2E (`F1`–`F7`):** All `7/7` faults reached `RESOLVED` (`durable`), `Root Match = True`, `Action Match = True`, `MTTD = 4.0s`, `MTTR = 9.57s–11.58s`, `TFI = 0.949–0.999`.
- **Twin Ablation (`F5`, `F2`):** `full_twin` rejected naive restart (`True`), whereas `no_twin` failed to reject naive restart (`False`).
