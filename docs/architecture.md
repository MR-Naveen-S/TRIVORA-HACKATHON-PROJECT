# Project Sentinel — Architecture (`docs/architecture.md`)

## 1. High-Level System Architecture

```
Judge Phone / Browser ──► Cloud Broker (Render / :8081): /judge, read-only SPA, PIN approvals
                             ▲ events + proofs (bounded outbox, seq-ordered, idempotent)
                             │ outbound only
Laptop Edge (Authoritative, :8080)
  ├── sentinel-prod : gateway -> api -> db ; worker -> db
  ├── sentinel-twin : isolated state/twin/, own DB & config
  └── Closed Loop   : Telemetry (m_ l_ e_ j_ q_, redact at ingest)
                   -> Detect (EWMA, 3-of-5, memory slope) + Correlate (D23 grouper, depmap, blast)
                   -> Diagnose (3-tier Brain + 12 post-checks)
                   -> Rehearse (TwinCloner, TFI, CFT control vs candidate)
                   -> Govern (G1..G7, Beta trust, budget, freeze)
                   -> Execute (allowlisted catalog, lock, change freeze, snapshot/undo, dockerproxy)
                   -> Verify (6-condition app-level check) -> Durability Soak -> Proof Ledger (SHA-256 + Ed25519)
```

## 2. Technology Justification (PDF §5.3)
- **FastAPI + Uvicorn + Pydantic v2:** Strict contract typing on `Diagnosis`, events, and commands; native SSE streaming every 2 s.
- **SQLite (WAL):** Zero-infrastructure single-file persistence for evidence, audit, `trust_updates`, and hash-chained `ledger`; hot-cloned safely via `sqlite3.Connection.backup()`.
- **NumPy + SciPy:** Exact EWMA/z-score, linear memory slope regression, `scipy.stats.beta.ppf` 5th-percentile credible bounds, and bootstrap CIs.
- **React 18 + TypeScript + Vite + Tailwind + TanStack Table + D3 + Recharts (D25):** One compiled SPA served by both local Edge (`:8080`) and Cloud (`:8081`), powering the Honeycomb Cluster Map, Infrastructure Explorer, and mobile-first PIN approval queue.
- **Docker Filtering Proxy (`execute/dockerproxy/`):** Enforces method/path allowlists, compose project scoping, and blocks `Privileged`, `CapAdd`, host binds outside `state/`, and `/exec`.

## 3. Reliability, Scalability & Cloud Cost
- **Cloud Disconnection (D20):** Lost cloud is never approval. Already-trusted auto actions continue up to 10 minutes; human-gated actions wait for local PIN (`:8080`) or expire safely at 120 s.
- **Bounded Outbox (5,000 events):** Drops oldest `metric` events under backpressure; never drops transitions, approvals, actions, or proof bundles.
- **Cost Controls:** Tier 1 (`claude-opus-5-5`, effort `low`) capped at `$0.50/incident`, dropping automatically to Tier 2 (Ollama `qwen2.5-coder`) or Tier 3 (deterministic playbook). Cloud broker runs on Render Free/Starter stateless tier.
