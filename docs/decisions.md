# Decision Log (D1–D25)

Seeded from `IMPLEMENTATION-PLAN.md` (Revision 2) §2 and Master Prompt §9:

- **D1:** Trust math vs demo — Keep Beta(1,1) posterior; seed 4 recorded successes from real eval runs with run ids.
- **D2:** CFT time — `demo` profile uses 1 replicate per arm; `full` uses 2 replicates; CI labelled sample-level CI.
- **D3:** TFI bands vs risk table — Unified TFI thresholds in `govern/policy.py` (`<0.55` escalate, `0.55-0.69` human, `>=0.70` low auto, `>=0.80` medium auto).
- **D4:** Control arm when inapplicable — Skip control when root is `db`/`gateway`, root is down, or `plan_a` is restart; require human approval.
- **D5:** Durability soak — Renamed from fault re-injection; twin in post-fix state under incident load (30s demo / 60s full) without ground-truth leak.
- **D6:** MTTR target — `<= 7 min` in `full` (DETECTED -> first passing verify window); `time to durable` reported separately.
- **D7:** SLO burn row — Moved to stretch S2 with error floor and demo windows.
- **D8:** Evidence id prefixes — `m_` metric, `l_` log, `e_` event/state change, `j_` journey run, `q_` queue job row.
- **D9:** Blast radius formula — `api` actions ≈ 1.0 (always human); only `worker` and `db` actions can qualify for auto.
- **D10:** Datadog status — Nov 30 Bits AI autonomous release acknowledged; Sentinel novelty centers on signature-computed trust + twin counterfactual proof.
- **D11:** Model id — `claude-opus-5-5` verified behind `Brain` interface; Sonnet 5.5 / Haiku 5.5 available via config.
- **D12:** VRAM — Victim/twin run on CPU; Ollama stays on GPU unless desktop VRAM pressure requires CPU fallback.
- **D13:** Unverified external numbers — Only cited with source attribution; measured local eval numbers lead.
- **D14:** Ed25519 ledger signing — SHA-256 hash chain is core; Ed25519 signature included via `cryptography`.
- **D15:** Filtering Docker proxy (CH7/S5) — `execute/dockerproxy/` alone mounts Docker socket with read-only & read-write listeners and explicit method/path/body allowlist.
- **D16:** Gate 2 fallback vs complete workflow — Gate 2 is fallback submission; Gate 4 + T21 + §9 checklist is complete workflow.
- **D17:** Fingerprint vs seed timing — Fingerprint = victim image digests + config/env hash + topology hash + `policy_version`.
- **D18:** Job replay path (CH6) — `quarantine_job` undo is rollback-only; add `replay_job` (high risk, human only, after RESOLVED).
- **D19:** Emergency stop precedence (CH8) — Authenticated `stop` always accepted and overrides pending approvals; local approval still passes G1–G7.
- **D20:** Cloud disconnect policy (CH13) — Already-trusted auto continues up to 10 min offline; human-gated actions wait for local PIN or expiry; lost cloud never approves.
- **D21:** Precision of safety claims (CH12) — "0 unsafe actions" stated strictly with exact N runs and suite names from `eval/results/`.
- **D22:** Evidence relevance proxy (CH1) — Deterministic dependency-path/window/kind check in code; semantic citation precision measured in T21.
- **D23:** Grouper join rule (CH9) — Join only on direct upstream/downstream path or shared anomalous dependency; siblings with healthy `db` stay separate.
- **D24:** Schedule adaptation — F3/F4 and stretch items cut first if behind; mandatory CH safety gates never cut.
- **D25:** UI stack — Single React + TypeScript + Vite + Tailwind SPA built once and served by both local FastAPI (`:8080`) and cloud FastAPI (`:8081`).
- **D26 (Environment Note):** Local Windows host lacks Docker Desktop; `victim/local_stack.py` provides real isolated multi-service HTTP + SQLite processes for `sentinel-prod` and `sentinel-twin` while preserving full `docker-compose.yml` and `execute/dockerproxy/` implementation + proxy tests.
- **D27 (Adaption AI Tier 1 Provider):** Integrated Adaption AI (`https://api.prod.adaptionlabs.ai/api/v1`, OpenAI-compatible `/chat/completions`) behind the `Brain` interface as `AdaptionBrain` using `ADAPTION_API_KEY` from `.env`, preserving Anthropic, Ollama, and deterministic Tier 3 fallbacks.
