# Project Sentinel — Autonomous Operations System (TRIVORA 2026)

> *"Don't just monitor systems. Make them resilient. Build Intelligent. Scale Limitless."*

Project Sentinel closes the full autonomous operations loop on a multi-service application (`gateway -> api -> db <- worker`):

`sense -> correlate -> diagnose (evidence-bound) -> rehearse on isolated twin (with control arm) -> gate (G1..G7) -> act (allowlisted catalog behind filtering proxy) -> verify (application-level 6-condition check) -> durability soak -> learn (Beta trust posterior) -> SHA-256 + Ed25519 proof ledger -> cloud outbox`.

## Setup & Run (<= 10 Commands)

```powershell
# 1. Create & activate Python 3.12 virtual environment
uv venv --python 3.12 .venv
.\.venv\Scripts\Activate.ps1

# 2. Install backend dependencies
uv pip install -r requirements.txt

# 3. Build frontend SPA & sync to cloud static dir
cd frontend; npm install; npm run build; cd ..
Copy-Item -Recurse -Force frontend\dist cloud\static

# 4. Run full safety, proxy, grouper, trust, and e2e tests
.\.venv\Scripts\pytest.exe -v

# 5. Run automated evaluation & generate eval/results/summary.md
.\.venv\Scripts\python.exe eval/run_eval.py

# 6. Start Edge Console (localhost:8080) and Cloud Broker (localhost:8081)
.\.venv\Scripts\uvicorn.exe engine.localui:app --host 127.0.0.1 --port 8080
.\.venv\Scripts\uvicorn.exe cloud.app:app --host 127.0.0.1 --port 8081
```

Open **http://127.0.0.1:8080** (Edge Console) and **http://127.0.0.1:8081** (Cloud Console).
Default demo PIN: `2026` (override via `.env`).
