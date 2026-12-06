"""Local FastAPI edge server (localhost:8080) serving full REST, 2s SSE, and React SPA."""

from __future__ import annotations

import asyncio
import json
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from chaos.faults import ALL_FAULTS, clear_all, inject
from engine.config import EVAL_RESULTS_DIR, ROOT_DIR, get_config
from engine.detect.blast import estimate_blast_radius
from engine.orchestrator import SentinelOrchestrator
from engine.telemetry.k8s_inventory import build_k8s_inventory
from engine.threat_router import router as threat_router

cfg = get_config()
app = FastAPI(title="Healy Unified Operations Console", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(threat_router)

ORCH: Optional[SentinelOrchestrator] = None
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"


def get_orchestrator() -> SentinelOrchestrator:
    global ORCH
    if ORCH is None:
        ORCH = SentinelOrchestrator(config=cfg)
        # Seed initial calm baseline + 4 real F5 runs so Demo Run 1 asks, Run 2 heals alone
        ORCH.seed_f5_runs(count=4)
        ORCH.start_background_loop()
        _start_cloud_sync(ORCH)
    return ORCH


def _start_cloud_sync(orch: SentinelOrchestrator) -> None:
    import threading
    import httpx
    from engine.cloudlink.commands import poll_cloud_commands

    def _sync_loop() -> None:
        drill_faults = ["F2", "F3", "F4", "F1"]
        drill_idx = 0
        last_drill_ts = time.time() - 35.0  # first drill ~10s after boot if queue is empty

        while True:
            try:
                now_ts = time.time()
                with orch._lock:
                    has_active_or_pending = any(
                        inc.get("state") in ("DIAGNOSING", "REHEARSING", "GATED", "AWAITING_APPROVAL", "EXECUTING", "VERIFYING", "SOAKING")
                        for inc in orch.incidents.values()
                    )
                if not orch.actuator.kill_switch_active and not has_active_or_pending and (now_ts - last_drill_ts >= 45.0):
                    fid = drill_faults[drill_idx % len(drill_faults)]
                    drill_idx += 1
                    last_drill_ts = now_ts
                    clear_all("sentinel-prod", orch.cluster.prod)
                    inject(fid, "sentinel-prod", orch.cluster.prod)
                    for _ in range(5):
                        res = orch.step(force_elapsed_s=100.0)
                        if res["opened"]:
                            break

                ok_flush, _ = orch.outbox.flush_to_cloud(cfg.cloud_url, cfg.cloud_token, limit=50)
                snap = _snapshot_payload(orch)
                with httpx.Client(timeout=8.0, trust_env=False) as client:
                    client.post(
                        f"{cfg.cloud_url.rstrip('/')}/api/sync_snapshot",
                        json=snap,
                        headers={"Authorization": f"Bearer {cfg.cloud_token}"},
                    )
                reachable, cmds = poll_cloud_commands(cfg.cloud_url, cfg.cloud_token)
                orch.cloud_connected = reachable or ok_flush
                if reachable:
                    orch.cloud_last_ok_ts = time.time()
                for cmd in cmds:
                    v_ok, _, _ = orch.verifier.verify_command(cmd, pin=cfg.local_pin)
                    if not v_ok:
                        continue
                    act = cmd.get("action")
                    if act == "stop":
                        orch.actuator.activate_kill_switch("Emergency stop from Cloud")
                    elif act == "reset_stop":
                        orch.actuator.reset_kill_switch()
                    elif act == "inject":
                        fid = str((cmd.get("params") or {}).get("fault_id", "")).upper()
                        if fid == "CLEAR":
                            clear_all("sentinel-prod", orch.cluster.prod)
                        elif fid in ALL_FAULTS:
                            inject(fid, "sentinel-prod", orch.cluster.prod)
                            for _ in range(4):
                                if orch.step(force_elapsed_s=100.0)["opened"]:
                                    break
                    elif act == "approve":
                        inc_id = str(cmd.get("incident_id", ""))
                        if inc_id in orch.incidents:
                            orch.incidents[inc_id]["approval_status"] = "approved"
                            orch.incidents[inc_id]["approval_actor"] = "operator-cloud"
                            orch._execute_and_verify(inc_id, actor="operator-cloud")
                    elif act == "deny":
                        inc_id = str(cmd.get("incident_id", ""))
                        if inc_id in orch.incidents:
                            orch.incidents[inc_id]["approval_status"] = "denied"
                            orch._transition(inc_id, "ESCALATED", "operator-cloud", {}, "Denied from cloud")
                            orch._finalize_proof(inc_id, outcome="escalated")
            except Exception:
                pass
            time.sleep(2.0)

    t = threading.Thread(target=_sync_loop, daemon=True)
    t.start()


@app.on_event("startup")
def on_startup() -> None:
    get_orchestrator()


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    orch = get_orchestrator()
    return {
        "status": "ok",
        "mode": "local",
        "edge_online": True,
        "kill_switch": orch.actuator.kill_switch_active,
    }


def _snapshot_payload(orch: SentinelOrchestrator) -> dict[str, Any]:
    prod_m = orch.last_prod_metrics
    twin_m = orch.last_twin_metrics
    incidents = list(reversed(list(orch.incidents.values())))
    active_inc = next((i for i in incidents if i["state"] not in ("RESOLVED", "ESCALATED", "FROZEN")), incidents[0] if incidents else None)

    prod_containers = prod_m.get("containers", [])
    twin_containers = twin_m.get("containers", [])
    all_containers = prod_containers + twin_containers

    # Annotate containers with incident / root / affected roles
    active_root = active_inc["root_service"] if active_inc and active_inc["state"] not in ("RESOLVED",) else None
    active_services = set(active_inc["services"]) if active_inc and active_inc["state"] not in ("RESOLVED",) else set()
    active_state = active_inc["state"] if active_inc else "WATCHING"

    for c in all_containers:
        c["incident_id"] = active_inc["incident_id"] if (c["namespace"] == "sentinel-prod" and active_inc and c["service"] in active_services and active_inc["state"] != "RESOLVED") else None
        c["is_root_candidate"] = (c["namespace"] == "sentinel-prod" and c["service"] == active_root)
        c["is_affected_downstream"] = (c["namespace"] == "sentinel-prod" and c["service"] in active_services and c["service"] != active_root)
        c["active_stage"] = active_state if (c["is_root_candidate"] or (c["namespace"] == "sentinel-twin" and active_state in ("REHEARSING", "SOAKING"))) else None

    # Evidence items for Logs & Telemetry explorer
    ev_logs = [e.to_dict() for e in orch.evidence.recent("l", limit=80)]
    ev_events = [e.to_dict() for e in orch.evidence.recent("e", limit=60)]
    ev_metrics = [e.to_dict() for e in orch.evidence.recent("m", limit=60)]
    ev_journeys = [e.to_dict() for e in orch.evidence.recent("j", limit=30)]
    ev_queue = [e.to_dict() for e in orch.evidence.recent("q", limit=30)]

    # Trust table per signature
    trust_rows = orch.trust.all_rows()
    prod_fp = orch.cluster.prod.get_fingerprint()
    f5_trust = None
    for inc in incidents:
        if inc.get("sig_hash") and inc.get("selected_plan"):
            f5_trust = asdict(orch.trust.evaluate(
                inc["sig_hash"],
                inc.get("sig_tokens", []),
                inc["selected_plan"]["action"],
                inc["selected_plan"]["service"],
                prod_fp,
            ))
            break
    if f5_trust is None:
        # Compute current F5 readiness from seeded rows
        f5_rows = [r for r in trust_rows if r["action"] == "quarantine_job"]
        if f5_rows:
            sig_h = f5_rows[0]["signature_hash"]
            f5_trust = asdict(orch.trust.evaluate(sig_h, ["worker", "restarts", "worker_poison_job"], "quarantine_job", "worker", prod_fp))

    ledger_ok, ledger_msg = orch.ledger.verify_chain()
    k8s_inv = build_k8s_inventory(all_containers, active_inc)

    return {
        "mode": "local",
        "ts": prod_m.get("ts"),
        "edge_online": True,
        "cloud_connected": orch.cloud_connected,
        "kill_switch": orch.actuator.kill_switch_active,
        "timing_profile": orch.cfg.timing_profile_name,
        "inventory": k8s_inv,
        "clusters": [
            {
                "name": "sentinel-edge",
                "status": "degraded" if active_root else "healthy",
                "namespaces": ["sentinel-prod", "sentinel-twin"],
                "nodes": 1,
                "services": 4,
                "containers": len(all_containers),
                "cpu_pct": round(sum(c["cpu_pct"] for c in prod_containers) / max(1, len(prod_containers)), 1),
                "mem_pct": round(sum(c["mem_pct"] for c in prod_containers) / max(1, len(prod_containers)), 1),
                "restarts": sum(c["restarts"] for c in prod_containers),
            }
        ],
        "prod_metrics": prod_m,
        "twin_metrics": twin_m,
        "journey": orch.last_journey,
        "metric_history": orch.metric_history[-90:],
        "containers": all_containers,
        "warnings": [asdict(w) for w in orch.spotter.warnings],
        "incidents": incidents,
        "active_incident": active_inc,
        "depmap": {
            "services": list(orch.depmap.services),
            "edges": [{"from": u, "to": v} for u, v in orch.depmap.edges],
            "blast_api": asdict(estimate_blast_radius("api", "rollback_image", prod_m, orch.depmap)),
            "blast_worker": asdict(estimate_blast_radius("worker", "quarantine_job", prod_m, orch.depmap)),
            "blast_db": asdict(estimate_blast_radius("db", "start_service", prod_m, orch.depmap)),
        },
        "evidence": {
            "logs": ev_logs,
            "events": ev_events,
            "metrics": ev_metrics,
            "journeys": ev_journeys,
            "queue": ev_queue,
        },
        "queue_rows": orch.cluster.prod.get_queue_rows(limit=30),
        "audit": [asdict(a) for a in orch.audit.records[-60:]],
        "trust": {
            "f5_summary": f5_trust,
            "rows": trust_rows[-40:],
            "frozen_chains": sorted(orch.trust.frozen_chains),
        },
        "ledger": {
            "valid": ledger_ok,
            "message": ledger_msg,
            "entries": [
                {
                    "seq": e.seq,
                    "incident_id": e.incident_id,
                    "ts": e.ts,
                    "prev_hash": e.prev_hash,
                    "entry_hash": e.entry_hash,
                    "signature_b64": e.signature_b64,
                    "bundle": e.bundle,
                }
                for e in reversed(orch.ledger.entries[-30:])
            ],
        },
        "scoreboard": orch.memory.scoreboard(),
        "brain_calls": [asdict(c) for c in orch.brain.call_log[-30:]],
        "outbox": {
            "pending": orch.outbox.pending_count(),
            "dropped_metrics": orch.outbox.dropped_metric_count,
        },
    }


@app.get("/api/snapshot")
def api_snapshot() -> dict[str, Any]:
    return _snapshot_payload(get_orchestrator())


@app.get("/api/stream")
async def api_stream() -> StreamingResponse:
    orch = get_orchestrator()

    async def gen():
        while True:
            payload = json.dumps(_snapshot_payload(orch), default=str)
            yield f"data: {payload}\n\n"
            await asyncio.sleep(2.0)

    return StreamingResponse(gen(), media_type="text/event-stream")


@app.get("/api/evidence/{eid}")
def api_get_evidence(eid: str) -> dict[str, Any]:
    orch = get_orchestrator()
    item = orch.evidence.get(eid)
    if not item:
        raise HTTPException(status_code=404, detail="Evidence ID not found")
    return item.to_dict()


@app.post("/api/approvals/{incident_id}")
def api_approval(incident_id: str, body: dict[str, Any]) -> dict[str, Any]:
    orch = get_orchestrator()
    action = str(body.get("action", "approve"))
    pin = str(body.get("pin", ""))
    ok, code, msg = orch.submit_local_approval(incident_id, action, pin, actor="operator-ui")
    if not ok:
        raise HTTPException(status_code=code, detail=msg)
    return {"ok": True, "message": msg}


@app.post("/api/stop")
def api_emergency_stop(body: dict[str, Any] | None = None) -> dict[str, Any]:
    orch = get_orchestrator()
    pin = str((body or {}).get("pin", cfg.local_pin))
    active = next((i["incident_id"] for i in orch.incidents.values() if i["state"] not in ("RESOLVED", "ESCALATED", "FROZEN")), "SYSTEM")
    ok, code, msg = orch.submit_local_approval(active, "stop", pin, actor="operator-stop")
    if not ok:
        raise HTTPException(status_code=code, detail=msg)
    return {"ok": True, "message": msg}


@app.post("/api/stop/reset")
def api_reset_stop() -> dict[str, Any]:
    orch = get_orchestrator()
    orch.actuator.reset_kill_switch()
    return {"ok": True}


@app.post("/api/chaos/inject")
def api_inject_fault(body: dict[str, Any]) -> dict[str, Any]:
    orch = get_orchestrator()
    fid = str(body.get("fault_id", "F5")).upper()
    if fid not in ALL_FAULTS:
        raise HTTPException(status_code=400, detail=f"Unknown fault {fid}")
    res = inject(fid, "sentinel-prod", orch.cluster.prod)
    # Trigger immediate pipeline steps so UI reflects detection within ~2 seconds
    for _ in range(4):
        step_res = orch.step(force_elapsed_s=100.0)
        if step_res["opened"]:
            break
    return res


@app.post("/api/chaos/clear")
def api_clear_faults() -> dict[str, Any]:
    orch = get_orchestrator()
    res = clear_all("sentinel-prod", orch.cluster.prod)
    orch.step(force_elapsed_s=100.0)
    return res


@app.post("/api/ledger/verify")
def api_verify_ledger() -> dict[str, Any]:
    orch = get_orchestrator()
    ok, msg = orch.ledger.verify_chain()
    return {"valid": ok, "message": msg, "entries": len(orch.ledger.entries)}


@app.get("/api/eval/results")
def api_eval_results() -> dict[str, Any]:
    summary_file = EVAL_RESULTS_DIR / "summary.json"
    if summary_file.exists():
        return json.loads(summary_file.read_text(encoding="utf-8"))
    return {"available": False, "note": "Run eval/run_eval.py to populate evaluation results."}


@app.post("/api/eval/run")
def api_run_eval() -> dict[str, Any]:
    from eval.run_eval import run_all_eval
    return run_all_eval()


@app.post("/api/demo/reset")
def api_demo_reset() -> dict[str, Any]:
    orch = get_orchestrator()
    clear_all("sentinel-prod", orch.cluster.prod)
    clear_all("sentinel-twin", orch.cluster.twin)
    orch.trust.clear_all()
    orch.incidents.clear()
    orch.grouper.active_incidents.clear()
    orch.grouper.closed_incident_ids.clear()
    orch.actuator.reset_kill_switch()
    runs = orch.seed_f5_runs(count=4)
    return {"ok": True, "seeded_runs": runs}


@app.post("/api/trust/unfreeze")
def api_unfreeze_trust(body: dict[str, Any]) -> dict[str, Any]:
    orch = get_orchestrator()
    pin = str(body.get("pin", ""))
    chain = str(body.get("chain", ""))
    if pin != cfg.local_pin:
        raise HTTPException(status_code=403, detail="Invalid PIN")
    if chain:
        orch.trust.unfreeze_chain(chain)
    else:
        for ch in list(orch.trust.frozen_chains):
            orch.trust.unfreeze_chain(ch)
    return {"ok": True, "frozen_chains": sorted(orch.trust.frozen_chains)}


@app.post("/api/jobs/replay")
def api_replay_job(body: dict[str, Any]) -> dict[str, Any]:
    orch = get_orchestrator()
    pin = str(body.get("pin", ""))
    key = str(body.get("key", ""))
    if pin != cfg.local_pin:
        raise HTTPException(status_code=403, detail="PIN required for high-risk replay_job (D18)")
    ok, msg, _ = orch.actuator.execute(
        incident_id="REPLAY",
        namespace="sentinel-prod",
        action="replay_job",
        service="worker",
        params={"key": key},
        plan_hash="manual-replay",
        actor="operator-pin",
        instance=orch.cluster.prod,
        skip_freeze_check=True,
    )
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"ok": True, "replayed": key}


if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str) -> Any:
    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return HTMLResponse("<h3>Frontend not built yet. Run npm run build in frontend/.</h3>")
