"""Containerized victim API service (FastAPI) exposing /health, /metrics, /login, /orders."""

from __future__ import annotations

import json
import os
import sqlite3
import time
import uuid
from pathlib import Path
from fastapi import FastAPI, HTTPException

app = FastAPI(title="Sentinel Victim API")
STATE_PATH = Path(os.environ.get("STATE_PATH", "/state/config.json"))
DB_PATH = Path(os.environ.get("VICTIM_DB", "/state/victim.db"))
IMAGE_TAG = os.environ.get("API_TAG", "v1")
DB_POOL = int(os.environ.get("DB_POOL", "10"))
_LEAK_BUCKET: list[bytes] = []
_METRICS = {"rps": 0.0, "errors": 0, "requests": 0, "latencies": []}


def _cfg() -> dict:
    if STATE_PATH.exists():
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    return {}


@app.get("/health")
def health():
    return {"status": "ok", "image_tag": IMAGE_TAG, "db_pool": DB_POOL}


@app.get("/metrics")
def metrics():
    lats = sorted(_METRICS["latencies"][-100:]) or [15.0]
    p95 = lats[min(len(lats) - 1, int(0.95 * len(lats)))]
    req = max(1, _METRICS["requests"])
    return {
        "rps": round(_METRICS["rps"], 2),
        "p95_ms": round(p95, 2),
        "error_rate": round(_METRICS["errors"] / req, 4),
        "db_connections": DB_POOL,
    }


@app.post("/login")
def login(username: str = "demo_user"):
    return {"ok": True, "user_id": 1, "username": username, "trace_id": uuid.uuid4().hex[:12]}


@app.post("/orders")
def create_order(item: str = "widget", amount_cents: int = 1999):
    t0 = time.perf_counter()
    _METRICS["requests"] += 1
    cfg = _cfg()
    if cfg.get("cache_unbounded"):
        _LEAK_BUCKET.append(b"x" * 65536)
    if IMAGE_TAG != "v1":
        _METRICS["errors"] += 1
        raise HTTPException(status_code=500, detail="Bad deploy v2 KeyError")
    if DB_POOL <= 1:
        time.sleep(0.35)
    with sqlite3.connect(str(DB_PATH)) as conn:
        conn.execute(
            "INSERT INTO orders (user_id, item, amount_cents, status, created_at) VALUES (1, ?, ?, 'created', datetime('now'))",
            (item, amount_cents),
        )
        oid = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
        key = f"order-{oid}-{uuid.uuid4().hex[:6]}"
        conn.execute(
            "INSERT OR IGNORE INTO jobs (idempotency_key, order_id, payload_json, status, attempts, created_at) VALUES (?, ?, ?, 'pending', 0, datetime('now'))",
            (key, oid, json.dumps({"order_id": oid, "poison": False})),
        )
        conn.commit()
    _METRICS["latencies"].append((time.perf_counter() - t0) * 1000.0)
    return {"order_id": oid, "idempotency_key": key}


@app.get("/orders/{user_id}")
def list_orders(user_id: int):
    with sqlite3.connect(str(DB_PATH)) as conn:
        rows = conn.execute("SELECT id, item, amount_cents, status FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 10", (user_id,)).fetchall()
    return {"orders": [{"id": r[0], "item": r[1], "amount_cents": r[2], "status": r[3]} for r in rows]}
