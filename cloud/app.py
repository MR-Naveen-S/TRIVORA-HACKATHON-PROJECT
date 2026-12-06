"""Cloud FastAPI broker & read-only/approval SPA host (Render deploy target, T2, T7, CH13)."""

from __future__ import annotations

import os

import asyncio
import json
import time
from collections import defaultdict, deque
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from engine.config import ROOT_DIR, get_config
from engine.govern.approval import build_signed_command
from engine.threat_router import router as threat_router

cfg = get_config()
app = FastAPI(title="Healy Cloud Console", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(threat_router)

MAX_EVENT_BYTES = int(os.environ.get("MAX_EVENT_BYTES", str(2 * 1024 * 1024)))
RATE_WINDOW_S = 1.0
RATE_LIMIT_PER_IP = 10
CHAOS_COOLDOWN_S = 30.0

CLOUD_STATE: dict[str, Any] = {
    "events": [],
    "seen_keys": set(),
    "pending_commands": [],
    "last_poll_ts": 0.0,
    "cmd_seq": 0,
    "last_chaos_ts": 0.0,
    "active_fault": None,
    "incidents": {},
    "latest_heartbeat": {},
    "latest_snapshot": {},
    "proofs": [],
    "ip_hits": defaultdict(lambda: deque(maxlen=40)),
}

STATIC_DIR = ROOT_DIR / "cloud" / "static"


def reset_cloud_state() -> None:
    CLOUD_STATE["events"].clear()
    CLOUD_STATE["seen_keys"].clear()
    CLOUD_STATE["pending_commands"].clear()
    CLOUD_STATE["last_poll_ts"] = 0.0
    CLOUD_STATE["cmd_seq"] = 0
    CLOUD_STATE["last_chaos_ts"] = 0.0
    CLOUD_STATE["active_fault"] = None
    CLOUD_STATE["incidents"].clear()
    CLOUD_STATE["latest_heartbeat"].clear()
    CLOUD_STATE["latest_snapshot"].clear()
    CLOUD_STATE["proofs"].clear()
    CLOUD_STATE["ip_hits"].clear()


def _check_auth(authorization: str | None) -> None:
    expected = f"Bearer {cfg.cloud_token}"
    if authorization != expected:
        raise HTTPException(status_code=401, detail="Unauthorized")


def _check_rate_limit(request: Request) -> None:
    ip = request.client.host if request.client else "unknown"
    now = time.time()
    q = CLOUD_STATE["ip_hits"][ip]
    while q and now - q[0] > RATE_WINDOW_S:
        q.popleft()
    if len(q) >= RATE_LIMIT_PER_IP:
        raise HTTPException(status_code=429, detail="Rate limit exceeded")
    q.append(now)


def _is_edge_online() -> bool:
    last = CLOUD_STATE["last_poll_ts"]
    if last <= 0:
        return False
    return (time.time() - last) <= cfg.timing.edge_offline_threshold_s


def _build_cloud_snapshot() -> dict[str, Any]:
    snap = dict(CLOUD_STATE["latest_snapshot"] or {})
    hb = CLOUD_STATE["latest_heartbeat"] or {}
    prod_m = snap.get("prod_metrics") or hb.get("metrics") or {
        "rps": 0.0, "p95_ms": 0.0, "error_rate": 0.0, "queue_depth": 0, "db_connections": 0, "containers": []
    }
    containers = snap.get("containers") or prod_m.get("containers") or []
    incidents = snap.get("incidents") or list(CLOUD_STATE["incidents"].values())

    return {
        "mode": "cloud",
        "ts": snap.get("ts") or prod_m.get("ts") or "",
        "edge_online": _is_edge_online(),
        "cloud_connected": True,
        "kill_switch": bool(snap.get("kill_switch", False)),
        "timing_profile": snap.get("timing_profile", "demo"),
        "clusters": snap.get("clusters") or [
            {
                "name": "sentinel-edge",
                "status": "healthy" if _is_edge_online() else "offline",
                "namespaces": ["sentinel-prod", "sentinel-twin"],
                "nodes": 1,
                "services": 4,
                "containers": len(containers),
                "cpu_pct": 0.0,
                "mem_pct": 0.0,
                "restarts": 0,
            }
        ],
        "prod_metrics": prod_m,
        "twin_metrics": snap.get("twin_metrics") or {"containers": []},
        "journey": snap.get("journey") or hb.get("journey") or {"ok": False, "step": "waiting", "latency_ms": 0, "error": "Waiting for edge sync", "ts": ""},
        "metric_history": snap.get("metric_history") or [],
        "containers": containers,
        "inventory": snap.get("inventory") or {
            "containers": containers, "pods": [], "clusters": [], "deployments": [], "replica_sets": [], "services": [], "nodes": [], "spans": []
        },
        "warnings": snap.get("warnings") or hb.get("warnings") or [],
        "incidents": incidents,
        "active_incident": snap.get("active_incident") or (incidents[0] if incidents else None),
        "depmap": snap.get("depmap") or {
            "services": ["gateway", "api", "db", "worker"],
            "edges": [{"from": "gateway", "to": "api"}, {"from": "api", "to": "db"}, {"from": "worker", "to": "db"}],
            "blast_api": {"blast_radius": 1.0, "total_rps": 18, "affected_rps": 18, "inbound_rps_per_consumer": {}, "affected_services": ["api", "gateway"], "reason": "Synchronous tier"},
            "blast_worker": {"blast_radius": 0.15, "total_rps": 18, "affected_rps": 4, "inbound_rps_per_consumer": {}, "affected_services": ["worker"], "reason": "Async worker"},
            "blast_db": {"blast_radius": 0.95, "total_rps": 18, "affected_rps": 18, "inbound_rps_per_consumer": {}, "affected_services": ["db", "api", "worker", "gateway"], "reason": "Data tier"},
        },
        "evidence": snap.get("evidence") or {"logs": [], "events": [], "metrics": [], "journeys": [], "queue": []},
        "queue_rows": snap.get("queue_rows") or [],
        "audit": snap.get("audit") or [],
        "trust": snap.get("trust") or {"f5_summary": None, "rows": [], "frozen_chains": []},
        "ledger": snap.get("ledger") or {"valid": True, "message": "Synced from edge", "entries": CLOUD_STATE["proofs"]},
        "scoreboard": snap.get("scoreboard") or {
            "incidents_total": len(incidents), "auto_healed_count": 0, "auto_healed_pct": 0.0,
            "mttd_s": 0.0, "mttr_s": 0.0, "time_to_durable_s": 0.0, "rollbacks": 0, "autonomy_precision": 1.0, "usd_per_incident": 0.0,
        },
        "brain_calls": snap.get("brain_calls") or [],
        "outbox": snap.get("outbox") or {"pending": 0, "dropped_metrics": 0},
    }


@app.on_event("startup")
def _start_embedded_edge() -> None:
    """EMBEDDED_EDGE=1: run the Sentinel edge loop inside this process, so no laptop is needed.
    It talks to this same server over loopback, so all cloud endpoints behave the same."""
    if os.environ.get("EMBEDDED_EDGE", "0") != "1":
        return
    import threading

    port = os.environ.get("PORT", "8080")
    os.environ["SENTINEL_CLOUD_URL"] = f"http://127.0.0.1:{port}"

    def _boot() -> None:
        time.sleep(3.0)  # let uvicorn bind the port first
        from engine import localui

        localui.cfg.cloud_url = os.environ["SENTINEL_CLOUD_URL"]
        localui.get_orchestrator()

    threading.Thread(target=_boot, daemon=True, name="embedded-edge").start()


@app.get("/healthz")
def healthz() -> dict[str, Any]:
    return {"status": "ok", "service": "sentinel-cloud", "edge_online": _is_edge_online()}


@app.get("/api/snapshot")
def cloud_snapshot() -> dict[str, Any]:
    return _build_cloud_snapshot()


@app.get("/api/stream")
async def cloud_stream() -> StreamingResponse:
    async def gen():
        while True:
            payload = json.dumps(_build_cloud_snapshot(), default=str)
            yield f"data: {payload}\n\n"
            await asyncio.sleep(2.0)
    return StreamingResponse(gen(), media_type="text/event-stream")


@app.post("/api/events")
async def ingest_events(request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    _check_auth(authorization)
    _check_rate_limit(request)

    body_bytes = await request.body()
    if len(body_bytes) > MAX_EVENT_BYTES:
        raise HTTPException(status_code=413, detail=f"Payload exceeds {MAX_EVENT_BYTES} byte limit")

    try:
        payload = json.loads(body_bytes.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON")

    events = payload.get("events", [payload] if "seq" in payload else [])
    accepted = 0
    for ev in events:
        ikey = str(ev.get("idempotency_key", ""))
        if not ikey or ikey in CLOUD_STATE["seen_keys"]:
            continue
        CLOUD_STATE["seen_keys"].add(ikey)
        CLOUD_STATE["events"].append(ev)
        if len(CLOUD_STATE["events"]) > 2000:
            CLOUD_STATE["events"] = CLOUD_STATE["events"][-2000:]
        accepted += 1
        kind = ev.get("kind")
        if kind == "heartbeat":
            CLOUD_STATE["latest_heartbeat"] = ev.get("data", {})
        elif kind == "snapshot":
            CLOUD_STATE["latest_snapshot"] = ev.get("data", {})
        elif kind == "transition":
            inc_id = ev.get("incident_id")
            CLOUD_STATE["incidents"].setdefault(inc_id, {"incident_id": inc_id, "timeline": []})
            CLOUD_STATE["incidents"][inc_id]["state"] = ev.get("state")
            CLOUD_STATE["incidents"][inc_id]["timeline"].append(ev.get("data", {}))
        elif kind == "proof":
            CLOUD_STATE["proofs"].append(ev.get("data", {}))

    CLOUD_STATE["events"].sort(key=lambda e: int(e.get("seq", 0)))
    return {"accepted": accepted, "total": len(CLOUD_STATE["events"])}


@app.post("/api/sync_snapshot")
async def sync_snapshot(request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    _check_auth(authorization)
    body = await request.json()
    CLOUD_STATE["latest_snapshot"] = body
    return {"ok": True}


@app.get("/api/commands")
def poll_commands(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    _check_auth(authorization)
    CLOUD_STATE["last_poll_ts"] = time.time()
    cmds = list(CLOUD_STATE["pending_commands"])
    CLOUD_STATE["pending_commands"].clear()
    return {"commands": cmds}


@app.post("/api/chaos/inject")
def judge_inject(body: dict[str, Any], request: Request) -> dict[str, Any]:
    _check_rate_limit(request)
    now = time.time()
    if now - CLOUD_STATE["last_chaos_ts"] < CHAOS_COOLDOWN_S:
        rem = round(CHAOS_COOLDOWN_S - (now - CLOUD_STATE["last_chaos_ts"]), 1)
        raise HTTPException(status_code=429, detail=f"Cooldown active ({rem}s remaining)")

    fault_id = str(body.get("fault_id", "F5")).upper()
    CLOUD_STATE["last_chaos_ts"] = now
    CLOUD_STATE["active_fault"] = fault_id
    cmd = build_signed_command(
        _next_cloud_seq(),
        "inject",
        {"fault_id": fault_id},
        "JUDGE",
        "",
        cfg.hmac_secret,
    )
    CLOUD_STATE["pending_commands"].append(cmd)
    return {"queued": True, "fault_id": fault_id, "command_id": cmd["id"]}


@app.post("/api/chaos/clear")
def judge_clear() -> dict[str, Any]:
    CLOUD_STATE["active_fault"] = None
    cmd = build_signed_command(_next_cloud_seq(), "inject", {"fault_id": "CLEAR"}, "JUDGE", "", cfg.hmac_secret)
    CLOUD_STATE["pending_commands"].append(cmd)
    return {"cleared": True}


def _next_cloud_seq() -> int:
    # ms clock keeps cloud seq above the edge's local counter (verifier needs monotonic seq)
    CLOUD_STATE["cmd_seq"] = max(CLOUD_STATE["cmd_seq"] + 1, int(time.time() * 1000))
    return CLOUD_STATE["cmd_seq"]


def _queue_stop_command(action: str, body: dict[str, Any] | None) -> dict[str, Any]:
    pin = str((body or {}).get("pin", ""))
    if pin != cfg.local_pin:
        raise HTTPException(status_code=403, detail="Invalid PIN")
    cmd = build_signed_command(_next_cloud_seq(), action, {}, "SYSTEM", "", cfg.hmac_secret)
    CLOUD_STATE["pending_commands"].append(cmd)
    # mirror right away so the UI flips before the next edge sync
    if CLOUD_STATE["latest_snapshot"] is not None:
        CLOUD_STATE["latest_snapshot"]["kill_switch"] = action == "stop"
    return {"ok": True, "queued": True, "command_id": cmd["id"]}


@app.post("/api/stop")
def cloud_stop(body: dict[str, Any] | None = None) -> dict[str, Any]:
    return _queue_stop_command("stop", body)


@app.post("/api/stop/reset")
def cloud_reset_stop(body: dict[str, Any] | None = None) -> dict[str, Any]:
    return _queue_stop_command("reset_stop", body)


@app.post("/api/approvals/{incident_id}")
def cloud_approve(incident_id: str, body: dict[str, Any]) -> dict[str, Any]:
    pin = str(body.get("pin", ""))
    if pin != cfg.local_pin:
        raise HTTPException(status_code=403, detail="Invalid PIN")
    action = str(body.get("action", "approve"))
    if action not in ("approve", "deny", "stop"):
        raise HTTPException(status_code=400, detail="Unsupported action")
    snap_inc = next((i for i in (CLOUD_STATE["latest_snapshot"].get("incidents") or []) if i.get("incident_id") == incident_id), None)
    plan_hash = str(body.get("plan_hash") or (snap_inc or {}).get("plan_hash", ""))
    cmd = build_signed_command(
        _next_cloud_seq(),
        action,
        {},
        incident_id,
        plan_hash,
        cfg.hmac_secret,
    )
    CLOUD_STATE["pending_commands"].append(cmd)
    return {"queued": True, "command": cmd}


@app.get("/api/eval/results")
def cloud_eval_results() -> dict[str, Any]:
    summary_file = ROOT_DIR / "eval" / "results" / "summary.json"
    if summary_file.exists():
        return json.loads(summary_file.read_text(encoding="utf-8"))
    return {"available": False}


@app.get("/api/state")
def cloud_state() -> dict[str, Any]:
    last = CLOUD_STATE["last_poll_ts"]
    offline_for = round(time.time() - last, 1) if last > 0 else None
    return {
        "mode": "cloud",
        "edge_online": _is_edge_online(),
        "edge_offline_seconds": offline_for,
        "incidents": list(CLOUD_STATE["incidents"].values()),
        "heartbeat": CLOUD_STATE["latest_heartbeat"],
        "proofs": CLOUD_STATE["proofs"],
        "events_count": len(CLOUD_STATE["events"]),
        "active_fault": CLOUD_STATE["active_fault"],
    }


if (STATIC_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(STATIC_DIR / "assets")), name="assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str) -> Any:
    index_file = STATIC_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return HTMLResponse("<h3>Sentinel Cloud SPA not built.</h3>")
