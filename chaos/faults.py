"""Chaos injector for Project Sentinel faults F1..F7.

NEVER imported by engine/. Used only by /judge, demo scripts, and eval harness.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any

from victim.local_stack import VictimInstance, get_cluster

ALL_FAULTS = ("F1", "F2", "F3", "F4", "F5", "F6", "F7")
PHASE1_FAULTS = ("F2", "F5", "F7")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def inject(fault_id: str, namespace: str = "sentinel-prod", instance: VictimInstance | None = None) -> dict[str, Any]:
    """Inject a cataloged fault into the specified victim instance."""
    fid = fault_id.upper()
    if fid not in ALL_FAULTS:
        raise ValueError(f"Unknown fault id: {fault_id}")
    inst = instance or get_cluster().get(namespace)

    with inst._lock:
        if fid == "F1":
            prev = inst.config["cache_unbounded"]
            inst.config["cache_unbounded"] = True
            inst._save_config()
            inst._emit_event("api", "config_change", {"key": "cache_unbounded", "previous": prev, "new_value": True})
            inst._emit_log("api", "WARN", "Config reloaded: cache_unbounded=true")
        elif fid == "F2":
            prev = inst.config["api_image_tag"]
            inst.config["api_image_tag"] = "v2"
            inst._save_config()
            inst._emit_event("api", "image_tag_change", {"previous": prev, "current": "v2"})
            inst._emit_log("api", "INFO", "Container recreated with image sentinel-api:v2")
        elif fid == "F3":
            prev = inst.config["DB_POOL"]
            inst.config["DB_POOL"] = 1
            inst._save_config()
            inst._emit_event("api", "env_change", {"key": "DB_POOL", "previous": prev, "new_value": 1})
            inst._emit_log("api", "WARN", "API environment updated: DB_POOL=1")
        elif fid == "F4":
            with inst._connect() as conn:
                conn.execute("DROP INDEX IF EXISTS idx_orders_user_id")
                conn.commit()
            inst._emit_event("db", "index_list_change", {"missing_index": "idx_orders_user_id", "table": "orders"})
            inst._emit_log("db", "WARN", "Schema index idx_orders_user_id dropped on orders")
        elif fid == "F5":
            key = f"poison-{uuid.uuid4().hex[:8]}"
            with inst._connect() as conn:
                conn.execute(
                    "INSERT INTO jobs (idempotency_key, order_id, payload_json, status, attempts, created_at) VALUES (?, 999, ?, 'poison', 0, ?)",
                    (key, json.dumps({"poison": True, "amount": "NaN_ERR"}), _now_iso()),
                )
                conn.commit()
            inst._emit_event("worker", "queue_poison_inserted", {"job_key": key})
            inst._emit_log("worker", "ERROR", f"Dequeued job {key}: malformed decimal payload")
        elif fid == "F6":
            inst.config["load_multiplier"] = 5
            inst._save_config()
            inst._emit_event("gateway", "load_change", {"multiplier": 5})
            inst._emit_log("gateway", "WARN", "Inbound traffic surge detected: 5x nominal RPS")
        elif fid == "F7":
            inst.config["db_up"] = False
            inst._save_config()
            inst._emit_event("db", "container_status", {"status": "down", "previous": "running"})
            inst._emit_log("db", "ERROR", "Container db stopped unexpectedly (exit 137)")

    return {"injected": fid, "namespace": inst.namespace, "ts": _now_iso()}


def clear_all(namespace: str = "sentinel-prod", instance: VictimInstance | None = None) -> dict[str, Any]:
    """Reset all fault conditions cleanly to baseline."""
    inst = instance or get_cluster().get(namespace)
    with inst._lock:
        inst.config.update({
            "cache_unbounded": False,
            "api_image_tag": "v1",
            "worker_image_tag": "v1",
            "DB_POOL": 10,
            "api_replicas": 1,
            "load_multiplier": 1,
            "db_up": True,
            "api_up": True,
            "worker_up": True,
            "gateway_up": True,
        })
        inst._leaked_mb = 0.0
        inst._orders_failed_during_outage = 0
        inst._save_config()
        with inst._connect() as conn:
            conn.execute("CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id)")
            conn.execute("DELETE FROM jobs WHERE status IN ('poison', 'crashing')")
            conn.commit()
        for c in inst._containers.values():
            c.status = "running"
            c.health = "healthy"
            c.restarts = 0
            c.error_rate = 0.002
            c.p95_ms = 26.0
        inst._emit_event("gateway", "chaos_cleared", {"namespace": inst.namespace})
    return {"cleared": True, "namespace": inst.namespace, "ts": _now_iso()}
