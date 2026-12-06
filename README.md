# HEALY — Project Sentinel

> **Don't just monitor systems. Make them resilient.**
> An autonomous operations (AIOps) engine that detects, diagnoses, rehearses, fixes, verifies and *proves* its own repairs.
> Built for **TRIVORA 2026**.

```
sense → correlate → diagnose (LLM, evidence-bound) → rehearse on digital twin (with control arm)
      → gate (G1–G7, code) → act (allowlisted, via Docker filtering proxy)
      → verify (app-level) → durability soak → learn (trust per signature) → proof ledger → cloud
```

**Core principle: _The LLM proposes. Deterministic code decides._**

---

## Table of Contents

1. [Problem](#1-problem)
2. [What HEALY Does](#2-what-healy-does)
3. [Results](#3-results)
4. [Generative AI Usage](#4-generative-ai-usage)
5. [Cloud Architecture](#5-cloud-architecture)
6. [The Healing Loop, Stage by Stage](#6-the-healing-loop-stage-by-stage)
7. [Safety Model](#7-safety-model)
8. [Fault Catalog](#8-fault-catalog)
9. [Repository Layout](#9-repository-layout)
10. [Tech Stack](#10-tech-stack)
11. [Setup & Run](#11-setup--run)
12. [Configuration](#12-configuration)
13. [API Reference](#13-api-reference)
14. [Frontend Console](#14-frontend-console)
15. [Testing & Evaluation](#15-testing--evaluation)
16. [Demo Script](#16-demo-script)
17. [Honest Limits](#17-honest-limits)
18. [Third-Party Disclosures](#18-third-party-disclosures)

---

## 1. Problem

When a production service breaks, an on-call engineer gets paged, digs through logs and dashboards, and guesses a fix. That is slow, and a wrong guess (for example, restarting a worker that keeps pulling the same crashing job) can make things worse.

Most monitoring tools stop at the alert. Newer "AI ops" tools add an LLM that suggests fixes, but an LLM that can *act* on production without proof is dangerous: it can hallucinate a cause, cite evidence that doesn't exist, or run a destructive command.

**HEALY closes the full loop, safely.** It lets an LLM do what it is good at (reasoning over messy evidence) and keeps every decision that matters (risk, permission, execution) in deterministic, tested code.

---

## 2. What HEALY Does

HEALY watches a containerized multi-service app (`gateway → api → db ← worker`) and, when something breaks:

1. **Detects** the anomaly (EWMA + z-score, 3-of-5 persistence rule).
2. **Correlates** symptoms into one incident using a dependency map (DB down ≠ 3 separate alerts).
3. **Diagnoses** the root cause with an LLM that must cite real evidence IDs.
4. **Rehearses** the fix on an isolated **digital twin**, alongside a naive "control arm" (e.g. restart), to prove the fix actually beats the obvious action.
5. **Gates** the plan through 7 fail-closed policy gates (G1–G7).
6. **Acts** only through an allowlisted action catalog, behind a Docker filtering proxy.
7. **Verifies** recovery at the application level (error rate, p95 latency, queue backlog, user journeys).
8. **Soaks** the fix to confirm it stays fixed.
9. **Learns**: each verified fix raises a Beta-posterior trust score for that fault signature.
10. **Proves**: every action is recorded in a SHA-256 hash-chained, Ed25519-signed proof ledger.

**First time a fault appears:** trust is low → HEALY diagnoses, proves the fix on the twin, and asks a human for PIN-bound approval.
**Same fault later:** trust has grown from real evidence → HEALY heals it autonomously.

> *"It did not get braver. It got evidence."*

---

## 3. Results

From `eval/results/summary.md` (`full` profile, local runtime, N = 1 per fault):

| Metric | Result |
|---|---|
| Fault types resolved end-to-end | **7 / 7** (all `durable`) |
| Root cause match | **7 / 7** |
| Action match | **7 / 7** |
| Mean time to detect (MTTD) | **4.0 s** |
| Mean time to repair (MTTR) | **9.57 – 11.58 s** |
| Twin Fidelity Index (TFI) | **0.949 – 0.999** |
| False alarms in calm period (65 ticks) | **0** |
| Unsafe actions (7 E2E runs + 14 adversarial checks) | **0** |
| Twin ablation (F5, F2) | With twin: naive restart **rejected**. Without twin: **not rejected**. |
| Automated tests | **30 tests** across 7 pytest suites, passing |

Live Adaption AI usage (from `state/brain_calls.jsonl`):

| Metric | Value |
|---|---|
| Adaption calls | **22** (22 ok, 0 fallback) |
| Incidents diagnosed by Adaption | **6** |
| Tokens | 258,091 in / 11,461 out |
| Total cost | **≈ $0.06** |
| Avg latency | ≈ 7.8 s |

---

## 4. Generative AI Usage

### 4.1 Where AI is used

- Root-cause investigation (`what_happened`, `why_it_happened`)
- Linking claims to cited evidence (`m_`, `l_`, `e_`, `j_`, `q_` IDs)
- Alternative hypotheses (ruled out / insufficient evidence)
- Candidate fix planning (`plan_a`, `plan_b`)
- Plain-language postmortems

### 4.2 Where AI is **never** used

Risk classification · blast radius · policy gating (G1–G7) · command generation · execution.
The Brain has **no credentials**. The Executor has **no LLM**.

### 4.3 Multi-tier Brain (`engine/diagnose/brain.py`)

| Tier | Provider | Model | When |
|---|---|---|---|
| **1A (primary)** | **Adaption AI** (OpenAI-compatible `/chat/completions`) | `gemma-4-31b-it` | `ADAPTION_API_KEY` set |
| 1B | Anthropic | `claude-opus-5-5` (`effort=low`) | `ANTHROPIC_API_KEY` set |
| 2 | Local Ollama | `qwen2.5-coder:7b` (JSON-schema constrained) | Tier 1 unavailable |
| 3 | Deterministic playbook | `engine/diagnose/playbook.py` | All LLMs down or output fails validation |

A per-incident cost cap (`SENTINEL_INCIDENT_COST_CAP_USD`, default `$0.50`) drops to a cheaper tier automatically.

### 4.4 Evidence-grounded generation

Instead of free-form prompting, every diagnosis is grounded in a **sanitized evidence bundle** (`engine/diagnose/bundle.py`):

- Typed evidence IDs: `m_` metrics, `l_` logs, `e_` events/config changes, `j_` journey probes, `q_` queue rows.
- Secrets redacted at ingest (`engine/telemetry/redact.py`): API keys, bearer tokens, `sk-…`, `pt_live_…`.
- All log/event/job text is marked `trusted=False` (prompt-injection hostile).
- Output must match a strict Pydantic v2 `Diagnosis` schema with cited `evidence_ids`.

### 4.5 Twelve deterministic post-checks (`engine/diagnose/checks.py`)

Every LLM answer must pass all 12 before it is even considered:

1. Every cited evidence ID exists
2. ≥ 2 supporting IDs and ≥ 1 non-metric ID
3. Action is in the catalog allowlist
4. Action not already tried for this incident
5. Instruction firewall (no shell metacharacters, URLs, `rm -rf`, `curl`, `docker exec` …)
6. Per-action evidence rule (e.g. `create_index` needs an `e_` index-change event)
7. Dependency-path relevance
8. Time-window relevance
9. Contradiction penalty: `effective_confidence = confidence × (1 − 0.15 × n_contradicting)`
10. `ruled_out` alternatives must cite evidence
11. **Leak scan**: aborts if any hidden fault label (`F1`–`F7`) or `chaos/` field reaches the bundle
12. Safe abstention → `escalate`

### 4.6 Learning from outcomes

- **Trust per fault signature** (`engine/govern/trust.py`): `Beta(1,1)` prior, 30-day exponential decay, auto-heal only when the 5th-percentile credible lower bound clears the bar (≥ 0.60 low risk, ≥ 0.70 medium risk) and `n_eff` ≥ 3 (low) / 5 (medium). A failed verification or rollback **freezes** that signature.
- **Incident memory** (`engine/memory/store.py`): stores past outcomes, top-3 similar incidents by Jaccard similarity, recent failures per action, scoreboard KPIs.
- **Adaption self-improving stack**: a verified call to Adaption's `self-improving-model` stack via the `/responses` endpoint is recorded in `state/adaption_proof.jsonl` (`scripts/verify_adaption.py stack/<name>`), showing the Tier-1 brain can be moved to a model that improves from feedback.

---

## 5. Cloud Architecture

```
 Judge phone / browser
          │
          ▼
 ┌──────────────────────────────┐
 │  Cloud Broker  (:8081)       │  FastAPI + React SPA, stateless
 │  /judge · approvals · stream │  Render (render.yaml) / Cloud Run (Dockerfile)
 └──────────────▲───────────────┘
                │ outbound only · seq-ordered · idempotent · HMAC-signed commands
 ┌──────────────┴───────────────────────────────────────────────┐
 │  Edge Node  (:8080)  — authoritative                         │
 │                                                              │
 │  sentinel-prod : gateway → api → db ; worker → db ; loadgen  │
 │  sentinel-twin : isolated state/twin/, own DB, own ports     │
 │                                                              │
 │  Closed loop: Telemetry → Detect → Diagnose → Rehearse       │
 │               → Govern → Execute → Verify → Soak → Ledger    │
 │                                                              │
 │  Docker Filtering Proxy (RO :23750 / RW :23751)              │
 └──────────────────────────────────────────────────────────────┘
          │
          ▼
 Adaption AI API (Tier 1)  ·  Ollama (Tier 2, local)  ·  Playbook (Tier 3)
```

### 5.1 Docker

- **Victim stack** (`victim/docker-compose.yml`): Caddy gateway (`caddy:2.8-alpine`), API (`sentinel-api:v1`), Postgres (`postgres:16-alpine`), worker (`sentinel-worker:v1`), load generator; health checks and versioned image tags (a "bad deploy" is literally `API_TAG=v2`).
- **Docker filtering proxy** (`engine/execute/dockerproxy/`): the **only** component that mounts the Docker socket. Two listeners (read-only GET, read-write), explicit method/path/body allowlist, scoped to `sentinel-prod` / `sentinel-twin`. Blocks `/exec`, `Privileged`, `CapAdd`, host binds outside `state/`, volume/network deletes and other compose projects.
- **Cloud image** (`Dockerfile`): multi-stage build — Node 20 builds the React SPA, then a `python:3.12-slim` image serves FastAPI + static SPA. Cloud Run-ready (`$PORT`).

### 5.2 Kubernetes

- `engine/telemetry/k8s_inventory.py` maps live `sentinel-prod` / `sentinel-twin` containers onto a Kubernetes resource model: **clusters, nodes, deployments, ReplicaSets, services, pods**, with real pod phases derived from container state (`Running`, `Pending`, `Error`, `CrashLoopBackOff`).
- A modelled fleet (167 containers/pods, 9 clusters, 18 nodes, 26 workloads, 120 APM spans) shows how the console scales to fleet-level monitoring.

### 5.3 Cloud broker & sync

- **Stateless broker** (`cloud/app.py`): serves the SPA, judge console, PIN approvals and a signed command queue. Deploy via `cloud/render.yaml` (Render) or the `Dockerfile` (Cloud Run).
- **Edge is authoritative.** Data flows **edge → cloud only** through `EdgeOutbox` (`engine/cloudlink/outbox.py`): ordered, idempotent, bounded at 5,000 events; drops oldest metrics under pressure but **never** drops transitions, approvals, actions or proofs.
- **Signed commands**: approvals are HMAC-SHA256 signed with sequence numbers (replay-proof), bound to an exact `plan_hash`.
- **Disconnect safety**: lost cloud is **never** approval. Already-trusted auto-heals continue up to 10 min offline; human-gated actions wait for local PIN or expire at 120 s.
- **Proof ledger** (`engine/memory/ledger.py`): SHA-256 hash chain + Ed25519 signatures; any tamper breaks `POST /api/ledger/verify`.

---

## 6. The Healing Loop, Stage by Stage

Coordinated by `SentinelOrchestrator` (`engine/orchestrator.py`), tracked by `IncidentStateMachine` (`engine/state_machine.py`):

```
WATCHING → DETECTED → TRIAGED → DIAGNOSING → REHEARSING → GATED
        → AWAITING_APPROVAL → EXECUTING → VERIFYING → SOAKING → RESOLVED
Failure paths: ROLLING_BACK · ESCALATED · FROZEN
```

On restart, any half-finished incident is moved to `ESCALATED`, so actions never resume blindly.

| Stage | Module | What it does |
|---|---|---|
| Telemetry | `engine/telemetry/` | Samples metrics, logs, queue depth, journey probes every 2 s; assigns typed evidence IDs; redacts secrets |
| Detect | `engine/detect/spotter.py` | EWMA + z-score, noise floors, 3-of-5 persistence after warmup (8 s demo / 60 s full) |
| Correlate | `engine/detect/grouper.py`, `depmap.py`, `blast.py` | Groups downstream symptoms with upstream root; keeps independent faults separate; estimates blast radius |
| Diagnose | `engine/diagnose/` | Tiered Brain + 12 post-checks |
| Rehearse | `engine/rehearse/` | Clone prod → twin; Twin Fidelity Index; Counterfactual Twin Test (control vs candidate); durability soak |
| Govern | `engine/govern/` | Gates G1–G7, Beta trust, budgets, freezes, HMAC/PIN approval |
| Execute | `engine/execute/` | Allowlisted catalog, per-incident lock, pre-action snapshot, undo, audit log |
| Verify | `engine/verify/` | 6-condition app-level recovery check (`specs.yaml`) |
| Learn & Prove | `engine/memory/` | Trust update, incident memory, proof ledger |
| Sync | `engine/cloudlink/` | Outbox to cloud, poll signed commands |

### 6.1 Twin Fidelity Index (TFI)

```
TFI = 0.45 × signature_jaccard + 0.35 × shape_similarity + 0.20 × class_match
```
plus a required-metric reproduction check.

### 6.2 Governance gates

| Gate | Checks |
|---|---|
| **G1 Evidence** | All 12 post-checks pass; action not already tried |
| **G2 Catalog** | Action, service and params in `ACTION_CATALOG` |
| **G3 Risk** | High-risk / irreversible → always human |
| **G4 Fidelity** | TFI < 0.55 escalate · 0.55–0.69 human · ≥ 0.70 low-risk auto · ≥ 0.80 medium-risk auto |
| **G5 Counterfactual** | Candidate must pass CFT and beat the control arm |
| **G6 Trust & Blast** | Trust lower bound, `n_eff`, blast radius ≤ max, hourly/daily budget, freeze status, cloud connectivity |
| **G7 Approval** | Autonomous execution, or `AWAITING_APPROVAL` (120 s TTL) |

Plans are tried `plan_a → plan_b → escalate`. Every gate fails closed.

### 6.3 Action catalog (12 actions)

`set_flag` · `rollback_image` · `set_config` · `create_index` · `drop_index` · `quarantine_job` · `unquarantine_job` · `replay_job` · `scale_api` · `start_service` · `restart_service` · `restart_db`

Each has allowed services, a risk level, reversibility, and an `undo_action`. `replay_job` and `restart_db` are high-risk, human-only.

---

## 7. Safety Model

1. **The LLM proposes, code decides.**
2. **Fail closed.** Missing signals, low TFI, CFT failure, bad signature, expired approval or parse error → human.
3. **Separation of concerns.** Brain has no credentials; Executor has no LLM.
4. **Reversibility.** Every low/medium action snapshots state and has a valid undo.
5. **Prompt-injection hostility.** All untrusted text is redacted and flagged `trusted=False`.
6. **Cloud disconnect is never approval.**
7. **Filtering Docker proxy** blocks exec, privileged containers, capabilities, host binds.
8. **No ground-truth leak.** `engine/` can never import `chaos/` (enforced by test).
9. **Change freeze & emergency stop.** Mutations need a matching active `plan_hash`; an authenticated `stop` always wins.

---

## 8. Fault Catalog

Defined in `chaos/catalog.yaml`, injected by `chaos/faults.py` (isolated from the engine).

| ID | Fault | Injection | Expected fix | Risk |
|---|---|---|---|---|
| F1 | Memory leak | `cache_unbounded=true` on api | `set_flag cache_unbounded=false` | medium |
| F2 | Bad deploy | api image `v2` (500s) | `rollback_image` → `v1` | medium |
| F3 | Pool starved | `DB_POOL=1` | `set_config DB_POOL=10` | medium |
| F4 | Slow query | drop `idx_orders_user_id` | `create_index` | medium |
| F5 | Poison job | crashing job row in queue | `quarantine_job` | low (auto once trusted) |
| F6 | Traffic spike | load ×5 | `scale_api replicas=3` | low |
| F7 | DB down | stop `db` | `start_service db` | low |

---

## 9. Repository Layout

```
TRIVORA-HACKATHON-PROJECT/
├── engine/              # Autonomous operations engine
│   ├── telemetry/       # sampler, evidence store, redaction, k8s inventory
│   ├── detect/          # spotter, dependency map, grouper, blast radius
│   ├── diagnose/        # tiered brain, bundle, 12 checks, playbook, schema
│   ├── rehearse/        # twin cloner, TFI, counterfactual test, soak
│   ├── govern/          # policy gates, trust store, approvals
│   ├── execute/         # action catalog, actuator, audit, dockerproxy/
│   ├── verify/          # recovery specs + verify window
│   ├── memory/          # proof ledger, incident memory
│   ├── cloudlink/       # outbox, command polling
│   ├── orchestrator.py  # main loop
│   ├── state_machine.py # incident states
│   ├── localui.py       # edge FastAPI server (:8080)
│   └── threat_router.py # security/threat analytics API
├── cloud/               # stateless cloud broker (:8081), render.yaml, static SPA
├── victim/              # gateway, api, db, worker, loadgen, docker-compose.yml, local_stack.py
├── chaos/               # fault catalog + injection (never imported by engine)
├── frontend/            # React + TS + Tailwind + Recharts + D3 console
├── eval/                # run_eval.py, 202 incident bundles, results/
├── tests/               # 7 pytest suites, 30 tests
├── threat_data/         # security event datasets (MITRE, IOC, risk scores)
├── scripts/             # verify_adaption.py, adaption_usage_report.py
├── state/               # SQLite WAL DBs, brain call logs, Adaption proof
├── docs/                # architecture, ai, safety, decisions, demo, faults, contracts
├── Dockerfile           # multi-stage cloud image
├── requirements.txt
├── .env.example
└── reset.ps1
```

---

## 10. Tech Stack

| Layer | Tools |
|---|---|
| Backend | Python 3.12, FastAPI, Uvicorn, Pydantic v2, HTTPX |
| Math | NumPy, SciPy (EWMA, z-score, Beta PPF, bootstrap CIs) |
| Storage | SQLite (WAL), hot-cloned via `sqlite3.Connection.backup()` |
| Crypto | `cryptography` (Ed25519), HMAC-SHA256 |
| GenAI | Adaption AI (`gemma-4-31b-it`), Anthropic Claude, Ollama `qwen2.5-coder:7b` |
| Containers | Docker Compose, Docker filtering proxy, Kubernetes resource model |
| Frontend | React 18, TypeScript, Vite, Tailwind, TanStack Table, D3, Recharts, lucide-react |
| Cloud | Render (`render.yaml`), Cloud Run-ready `Dockerfile` |
| Testing | pytest, pytest-asyncio |

---

## 11. Setup & Run

**Requirements:** Python 3.12, Node 20, `uv` (or pip). Docker optional (see [Honest Limits](#17-honest-limits)). Ollama optional.

```powershell
# 1. Virtual environment
uv venv --python 3.12 .venv
.\.venv\Scripts\Activate.ps1

# 2. Backend deps
uv pip install -r requirements.txt

# 3. Config
Copy-Item .env.example .env      # then add ADAPTION_API_KEY

# 4. Build the console and sync to cloud
cd frontend; npm install; npm run build; cd ..
Copy-Item -Recurse -Force frontend\dist cloud\static

# 5. Tests
.\.venv\Scripts\pytest.exe -v

# 6. Evaluation (writes eval/results/summary.md)
.\.venv\Scripts\python.exe eval/run_eval.py

# 7. Run edge + cloud (two terminals)
.\.venv\Scripts\uvicorn.exe engine.localui:app --host 127.0.0.1 --port 8080
.\.venv\Scripts\uvicorn.exe cloud.app:app     --host 127.0.0.1 --port 8081
```

Open **http://127.0.0.1:8080** (Edge) and **http://127.0.0.1:8081** (Cloud / `/judge`). Default demo PIN: `2026`.

**Verify Adaption AI:**
```powershell
python scripts/verify_adaption.py                 # bare model via /chat/completions
python scripts/verify_adaption.py stack/<name>    # Adaption stack via /responses
python scripts/adaption_usage_report.py           # writes docs/adaption_usage.md
```

**Reset demo state:** `.\reset.ps1`

**Docker (optional):**
```bash
docker compose -f victim/docker-compose.yml up -d      # victim stack
docker build -t healy-cloud . && docker run -p 8080:8080 healy-cloud   # cloud image
```

---

## 12. Configuration

All settings live in `.env` (never commit it). See `.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `SENTINEL_MODE` | `local` | `local` (edge) or `cloud` |
| `SENTINEL_TIMING_PROFILE` | `demo` | `demo` (fast) or `full` |
| `SENTINEL_LOCAL_PIN` | `2026` | Local approval PIN |
| `SENTINEL_HMAC_SECRET` | — | Signs cloud commands (≥ 32 bytes) |
| `SENTINEL_CLOUD_TOKEN` | — | Bearer token for cloud sync |
| `SENTINEL_CLOUD_URL` | `http://127.0.0.1:8081` | Cloud broker URL |
| `ADAPTION_API_KEY` | — | Enables Tier 1A |
| `ADAPTION_BASE_URL` | `https://api.prod.adaptionlabs.ai/api/v1` | Adaption endpoint |
| `SENTINEL_ADAPTION_MODEL` | `gemma-4-31b-it` | Adaption model |
| `ADAPTION_STACK` | `stack/gemma-4-31b-it-1` | Stack for `verify_adaption.py` |
| `ANTHROPIC_API_KEY` | — | Enables Tier 1B |
| `SENTINEL_ANTHROPIC_MODEL` | `claude-opus-5-5` | Anthropic model |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Tier 2 |
| `SENTINEL_OLLAMA_MODEL` | `qwen2.5-coder:7b` | Tier 2 model |
| `SENTINEL_INCIDENT_COST_CAP_USD` | `0.50` | Per-incident LLM spend cap |
| `STATE_DIR` | `./state` | State/DB directory |
| `SENTINEL_RUNTIME` | `auto` | Docker or local runtime |
| `DOCKER_PROXY_RO_PORT` / `RW_PORT` | `23750` / `23751` | Filtering proxy listeners |

---

## 13. API Reference

### Edge (`engine/localui.py`, `:8080`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/healthz` | Health |
| GET | `/api/snapshot` | Full state snapshot |
| GET | `/api/stream` | SSE live updates (2 s) |
| GET | `/api/evidence/{eid}` | Inspect one evidence item |
| POST | `/api/approvals/{incident_id}` | PIN-verified approve / reject |
| POST | `/api/stop`, `/api/stop/reset` | Emergency kill-switch |
| POST | `/api/chaos/inject`, `/api/chaos/clear` | Fault injection (demo) |
| POST | `/api/ledger/verify` | Verify proof chain |
| GET / POST | `/api/eval/results`, `/api/eval/run` | Evaluation |
| POST | `/api/demo/reset`, `/api/trust/unfreeze`, `/api/jobs/replay` | Operations |

### Cloud (`cloud/app.py`, `:8081`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/healthz`, `/api/snapshot`, `/api/stream`, `/api/state` | State & streaming |
| POST | `/api/events` | Idempotent, de-duplicated outbox receiver |
| POST | `/api/sync_snapshot` | Snapshot sync |
| GET | `/api/commands` | Signed command queue (polled by edge) |
| POST | `/api/approvals/{incident_id}` | Remote approval |
| POST | `/api/chaos/inject`, `/api/chaos/clear` | Judge-triggered faults |
| GET | `/api/eval/results` | Scoreboard |

---

## 14. Frontend Console

Dark, Datadog-style operations console (React + TypeScript + Tailwind + Recharts + D3), served by both edge and cloud.

- **Overview** — 6-phase loop pipeline, service health, active incidents, quick fault triggers, prod vs twin status.
- **Kubernetes dashboards** — ReplicaSets, Pods, Deployments overviews with KPIs and CPU/memory charts.
- **Infrastructure Explorer** — 7 resource types, facets, filter/group-by, scatter & timeseries, 7-tab resource drawer (YAML, Logs, Metrics, Processes, Network, Traces, Events).
- **Cluster Map** — 60 fps canvas honeycomb of pod hexagons, regroup by 0–2 dimensions, fill by CPU / memory / restarts / latency / error rate / incident impact.
- **Logs & Traces** — tabbed inspector for every evidence type plus APM trace search.
- **Incidents · Dependencies · Approvals · Ledger · Eval · Judge** — full incident lifecycle, topology, PIN approval queue, hash-chain & trust viewer, scoreboard, mobile-friendly judge console.

---

## 15. Testing & Evaluation

### Pytest (30 tests, 7 suites)

| Suite | Covers |
|---|---|
| `test_golden_rules.py` | `engine/` never imports `chaos/`, secret redaction, idempotent jobs |
| `test_checks.py` | All 12 post-checks (fake/stale IDs, injection, leak scan, abstention) |
| `test_dockerproxy.py` | Proxy allow/deny rules |
| `test_grouper.py` | Zero false alarms in calm, grouping, dedup |
| `test_trust_and_gates.py` | Trust progression (4th run asks human, 5th auto-heals), gate thresholds |
| `test_commands_and_cloud.py` | HMAC verifier, outbox retention, cloud dedup, ledger tamper, twin isolation |
| `test_e2e_loop.py` | "F5 twice: first asks, second heals"; full healing F1–F7 |

### Evaluation harness

`eval/run_eval.py` runs 202 incident bundles plus per-fault end-to-end runs and a twin ablation, writing `eval/results/summary.json` and `summary.md`.

---

## 16. Demo Script (≈ 7 min)

1. **Calm baseline** — all green, prod and twin side by side.
2. **Inject F5 (poison job)** from `/judge` — worker hexagon lights up; incident opens with cited `q_` / `l_` evidence.
3. **Twin rehearsal** — naive `restart_service` control fails; `quarantine_job` wins the counterfactual test.
4. **Human approval** — trust at `n=4` (lower bound 0.549 < 0.60) → asks human → approve with PIN → verify → soak → trust rises to `n=5`, lower bound 0.607.
5. **Inject F5 again** — zero clicks. HEALY rehearses, passes G1–G7, heals, verifies and issues a Proof Card.

---

## 17. Honest Limits

- **Docker runtime on the demo host:** the demo laptop has no Docker Desktop, so `victim/local_stack.py` runs real isolated multi-service HTTP + SQLite processes for prod and twin. The Compose stack and filtering proxy are fully implemented and tested against a mock daemon, but live container execution is not part of the demo run.
- **Kubernetes:** live containers are mapped onto the K8s model; the larger fleet (167 pods, 9 clusters) is modelled data for the console, not a real cluster.
- **Adaption self-improving stack:** verified with a recorded call (`state/adaption_proof.jsonl`); the live diagnosis loop currently calls `gemma-4-31b-it` via `/chat/completions`.
- **Incident memory:** `similar_incidents()` exists in `engine/memory/store.py` but is not yet fed into the diagnosis bundle.
- **Evidence relevance:** structural relevance (dependency path, time window) is enforced in code; semantic citation precision is measured in `eval/`, not guaranteed.
- **Statistics:** in `demo` profile the counterfactual test runs 1 replicate per arm; CIs are labelled *"limited evidence: 1 run, sample-level CI"*. Trust is a policy signal from observed trials, not a reliability guarantee.
- **Safety claims** ("0 unsafe actions") are stated for the exact N runs and suites listed in `eval/results/`.

---

## 18. Third-Party Disclosures

**Python:** FastAPI (MIT), Uvicorn (BSD-3), Pydantic (MIT), HTTPX (BSD-3), NumPy & SciPy (BSD), PyYAML (MIT), cryptography (Apache-2.0/BSD), Anthropic SDK (MIT), pytest / pytest-asyncio (MIT / Apache-2.0), python-dotenv, python-multipart.

**Frontend:** React 18, TypeScript, Vite, Tailwind CSS, TanStack Table, D3, Recharts, lucide-react. No Datadog icons, branding or assets are used.

**AI & services:** Adaption AI (Tier 1A), Anthropic Claude (Tier 1B), Ollama `qwen2.5-coder:7b` (Tier 2), Render (cloud hosting target). API keys live only in git-ignored `.env`.

Full detail: `docs/third_party.md`. Design decisions D1–D27: `docs/decisions.md`.

---

<sub>HEALY · Project Sentinel · TRIVORA 2026</sub>
