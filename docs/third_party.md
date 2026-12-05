# Third-Party Disclosures (`third_party.md`)

All third-party libraries, models, and services used by Project Sentinel:

## Python Backend & Data Libraries
- **FastAPI** (`0.115.6`, MIT) — Local & Cloud REST/SSE API servers.
- **Uvicorn** (`0.34.0`, BSD-3-Clause) — ASGI web server.
- **Pydantic** (`2.10.4`, MIT) — Frozen contracts, Diagnosis schema validation, config.
- **HTTPX** (`0.28.1`, BSD-3-Clause) — Async/sync HTTP telemetry, journey probing, Ollama & proxy client.
- **NumPy** (`2.2.1`, BSD) & **SciPy** (`1.15.0`, BSD) — EWMA, z-score, memory slope regression, Beta posterior PPF, bootstrap CIs.
- **PyYAML** (`6.0.2`, MIT) — `chaos/catalog.yaml` & `engine/verify/specs.yaml`.
- **cryptography** (`44.0.0`, Apache-2.0 / BSD) — Ed25519 proof ledger signing.
- **Anthropic Python SDK** (`0.45.2`, MIT) — Tier 1 GenAI provider (`claude-opus-5-5`).
  - *Adapter note:* Plan §4.5 mentions `betas=["server-side-fallback-2026-07-01"]` and `client.beta.messages.parse`. Isolated behind an adapter in `engine/diagnose/brain.py` with automatic fallback to `client.messages.create` JSON-schema output if unsupported by the installed SDK/API endpoint.
- **pytest / pytest-asyncio** (`8.3.4`, MIT / Apache-2.0) — Automated test suites.

## Frontend Libraries
- **React 18**, **TypeScript**, **Vite**, **Tailwind CSS** — Core SPA shell & styling.
- **@tanstack/react-table** — Sortable, filterable, grouped Infrastructure Explorer table.
- **d3** (`d3-hexbin`, `d3-zoom`, `d3-selection`) — Honeycomb Cluster Map layout & interactive zoom/pan.
- **Recharts** — Time-series metrics charts with baseline bands and anomaly markers.
- **lucide-react** — Original UI iconography (no Datadog icons/branding/assets).

## AI Models & Services
- **Adaption AI (`https://api.prod.adaptionlabs.ai/api/v1`)** — Hosted OpenAI-compatible Tier 1 LLM inference (`qwen3.5-397b`, `deepseek-v4-flash`, `glm-5.3-flash`, `gemma-4-31b-it`). API key stored exclusively in git-ignored `.env` (`ADAPTION_API_KEY`).
- **Anthropic Claude (`claude-opus-5-5`, fallback `claude-sonnet-5-5` / `claude-haiku-5-5`)** — Tier 1B provider when `ANTHROPIC_API_KEY` is configured.
- **Ollama (`qwen2.5-coder:7b`)** — Tier 2 local JSON-schema constrained diagnosis.
- **Render** — Cloud web hosting target (`cloud/render.yaml`).
