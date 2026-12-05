# Reset Project Sentinel to clean demo state (clears state DB, keeps eval results, re-seeds 4 real F5 runs)
$ErrorActionPreference = "Stop"
if (Test-Path "state") {
    Remove-Item -Recurse -Force "state"
}
New-Item -ItemType Directory -Force -Path "state\prod" | Out-Null
New-Item -ItemType Directory -Force -Path "state\twin" | Out-Null

.\.venv\Scripts\python.exe -c @"
from engine.orchestrator import SentinelOrchestrator
orch = SentinelOrchestrator()
runs = orch.seed_f5_runs(4)
print('Clean reset complete. Seeded F5 run IDs:', runs)
"@
