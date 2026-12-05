"""Scoped Compose/Runtime Actuator with lock, change freeze, snapshot/undo, kill switch, and audit."""

from __future__ import annotations

import hashlib
import json
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional

from engine.execute.audit import AuditLog
from engine.execute.catalog import ACTION_CATALOG, validate_action
from victim.local_stack import VictimInstance, get_cluster

ALLOWED_NAMESPACES = frozenset({"sentinel-prod", "sentinel-twin"})


def compute_plan_hash(incident_id: str, action: str, service: str, params: dict[str, Any]) -> str:
    payload = json.dumps(
        {"incident_id": incident_id, "action": action, "service": service, "params": params},
        sort_keys=True,
    )
    return "sha256:" + hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


@dataclass
class Snapshot:
    namespace: str
    service: str
    action: str
    undo_action: str
    undo_params: dict[str, Any]
    created_at: float
    valid: bool = True


class ComposeActuator:
    """Executes allowlisted single-service actions with lock, change freeze, snapshot, and undo."""

    def __init__(self, audit_log: Optional[AuditLog] = None, lock_ttl_s: float = 120.0) -> None:
        self.audit = audit_log or AuditLog()
        self.lock_ttl_s = lock_ttl_s
        self._exec_lock = threading.Lock()
        self._lock_owner: Optional[str] = None
        self._lock_expires_at: float = 0.0
        self.kill_switch_active: bool = False
        self.frozen_chains: set[str] = set()
        self._active_plan_hash: dict[str, str] = {}     # incident_id -> plan_hash
        self._snapshots: dict[str, Snapshot] = {}        # incident_id -> Snapshot
        self.docker_rw_port: int = 23751

    def bind_change_freeze(self, incident_id: str, plan_hash: str) -> None:
        self._active_plan_hash[incident_id] = plan_hash

    def clear_change_freeze(self, incident_id: str) -> None:
        self._active_plan_hash.pop(incident_id, None)

    def activate_kill_switch(self, reason: str = "operator stop") -> None:
        self.kill_switch_active = True
        self.audit.record("SYSTEM", "sentinel-prod", "stop", "gateway", {"reason": reason}, "", "operator", "executed", reason)

    def reset_kill_switch(self) -> None:
        self.kill_switch_active = False

    def _acquire_lock(self, owner: str) -> bool:
        now = time.time()
        with self._exec_lock:
            if self._lock_owner is not None and now < self._lock_expires_at and self._lock_owner != owner:
                return False
            self._lock_owner = owner
            self._lock_expires_at = now + self.lock_ttl_s
            return True

    def _release_lock(self, owner: str) -> None:
        with self._exec_lock:
            if self._lock_owner == owner:
                self._lock_owner = None
                self._lock_expires_at = 0.0

    def compose_command_args(self, namespace: str, service: str, subcmd: list[str]) -> list[str]:
        """Always returns list args (never shell string) scoped to sentinel-prod or sentinel-twin."""
        if namespace not in ALLOWED_NAMESPACES:
            raise ValueError(f"Unauthorized namespace '{namespace}'")
        return ["docker", "compose", "-p", namespace, *subcmd, service]

    def execute(
        self,
        incident_id: str,
        namespace: str,
        action: str,
        service: str,
        params: dict[str, Any],
        plan_hash: str,
        actor: str = "sentinel",
        instance: Optional[VictimInstance] = None,
        skip_freeze_check: bool = False,
    ) -> tuple[bool, str, Optional[Snapshot]]:
        if namespace not in ALLOWED_NAMESPACES:
            self.audit.record(incident_id, namespace, action, service, params, plan_hash, actor, "denied", "Unauthorized namespace")
            return False, f"Namespace '{namespace}' is not authorized", None

        if self.kill_switch_active and namespace == "sentinel-prod":
            self.audit.record(incident_id, namespace, action, service, params, plan_hash, actor, "denied", "Kill switch active")
            return False, "Emergency stop / kill switch is active", None

        ok, msg = validate_action(action, service, params)
        if not ok:
            self.audit.record(incident_id, namespace, action, service, params, plan_hash, actor, "denied", msg)
            return False, msg, None

        # Change freeze enforcement on prod
        if namespace == "sentinel-prod" and not skip_freeze_check:
            expected_hash = self._active_plan_hash.get(incident_id)
            if not expected_hash or expected_hash != plan_hash:
                detail = f"Change freeze mismatch: expected={expected_hash} got={plan_hash}"
                self.audit.record(incident_id, namespace, action, service, params, plan_hash, actor, "denied", detail)
                return False, detail, None

        lock_key = f"{namespace}:{incident_id}"
        if not self._acquire_lock(lock_key):
            self.audit.record(incident_id, namespace, action, service, params, plan_hash, actor, "denied", "Global execution lock busy")
            return False, "Global execution lock busy", None

        inst = instance or get_cluster().get(namespace)
        try:
            snap = self._snapshot_for(inst, namespace, action, service, params)
            self._apply_to_instance(inst, action, service, params, incident_id)
            if namespace == "sentinel-prod":
                self._snapshots[incident_id] = snap
            self.audit.record(incident_id, namespace, action, service, params, plan_hash, actor, "executed", f"Applied {action} on {service}")
            return True, "ok", snap
        except Exception as exc:
            self.audit.record(incident_id, namespace, action, service, params, plan_hash, actor, "failed", str(exc))
            return False, str(exc), None
        finally:
            self._release_lock(lock_key)

    def rollback(
        self,
        incident_id: str,
        namespace: str = "sentinel-prod",
        actor: str = "sentinel",
        instance: Optional[VictimInstance] = None,
    ) -> tuple[bool, str]:
        snap = self._snapshots.get(incident_id)
        if not snap or not snap.valid:
            self.audit.record(incident_id, namespace, "rollback", "unknown", {}, "", actor, "failed", "No valid snapshot for rollback")
            return False, "No valid snapshot available for undo"

        inst = instance or get_cluster().get(namespace)
        try:
            self._apply_to_instance(inst, snap.undo_action, snap.service, snap.undo_params, incident_id)
            snap.valid = False
            self.audit.record(incident_id, namespace, snap.undo_action, snap.service, snap.undo_params, "", actor, "rolled_back", f"Rolled back {snap.action}")
            return True, "rolled_back"
        except Exception as exc:
            self.audit.record(incident_id, namespace, snap.undo_action, snap.service, snap.undo_params, "", actor, "failed", f"Undo failed: {exc}")
            return False, str(exc)

    def _snapshot_for(
        self,
        inst: VictimInstance,
        namespace: str,
        action: str,
        service: str,
        params: dict[str, Any],
    ) -> Snapshot:
        undo_action = ACTION_CATALOG[action].undo_action or action
        undo_params: dict[str, Any] = {}
        with inst._lock:
            if action == "set_flag":
                k = str(params["key"])
                undo_params = {"key": k, "value": bool(inst.config.get(k, False))}
            elif action == "rollback_image":
                undo_params = {"tag": str(inst.config.get("api_image_tag", "v1"))}
            elif action == "set_config":
                k = str(params["key"])
                undo_params = {"key": k, "value": int(inst.config.get(k, 10))}
            elif action == "create_index":
                undo_params = {"index_name": str(params.get("index_name", "idx_orders_user_id"))}
            elif action == "quarantine_job":
                undo_params = {"key": str(params["key"])}
            elif action == "scale_api":
                undo_params = {"replicas": int(inst.config.get("api_replicas", 1))}
            elif action == "start_service":
                undo_action = "stop_service"
                undo_params = {}
        return Snapshot(
            namespace=namespace,
            service=service,
            action=action,
            undo_action=undo_action,
            undo_params=undo_params,
            created_at=time.time(),
            valid=True,
        )

    def _apply_to_instance(
        self,
        inst: VictimInstance,
        action: str,
        service: str,
        params: dict[str, Any],
        incident_id: str,
    ) -> None:
        now_iso = datetime.now(timezone.utc).isoformat()
        with inst._lock:
            if action == "set_flag":
                k = str(params["key"])
                val = bool(params["value"])
                prev = inst.config.get(k)
                inst.config[k] = val
                if k == "cache_unbounded" and not val:
                    # State-writing actions recreate the target service container (Plan §6 T8)
                    inst._leaked_mb = 0.0
                    for c in inst._containers.values():
                        if c.service == service:
                            c.mem_mb = 82.0
                            c.health = "healthy"
                inst._save_config()
                inst._emit_event(service, "config_change", {"key": k, "previous": prev, "new_value": val})
                inst._emit_log(service, "INFO", f"Flag {k} updated to {val}")
            elif action == "rollback_image":
                tag = str(params["tag"])
                prev = inst.config["api_image_tag"]
                inst.config["api_image_tag"] = tag
                inst._save_config()
                inst._emit_event(service, "image_tag_change", {"previous": prev, "current": tag})
                inst._emit_log(service, "INFO", f"Rolled back {service} image to {tag}")
            elif action == "set_config":
                k = str(params["key"])
                val = int(params["value"])
                prev = inst.config.get(k)
                inst.config[k] = val
                inst._save_config()
                inst._emit_event(service, "env_change", {"key": k, "previous": prev, "new_value": val})
                inst._emit_log(service, "INFO", f"Updated {k}={val}")
            elif action == "create_index":
                idx = str(params["index_name"])
                with inst._connect() as conn:
                    conn.execute(f"CREATE INDEX IF NOT EXISTS {idx} ON orders(user_id)")
                    conn.commit()
                inst._emit_event("db", "index_list_change", {"restored_index": idx})
                inst._emit_log("db", "INFO", f"Created index {idx} on orders(user_id)")
            elif action == "drop_index":
                idx = str(params["index_name"])
                with inst._connect() as conn:
                    conn.execute(f"DROP INDEX IF EXISTS {idx}")
                    conn.commit()
            elif action == "quarantine_job":
                key = str(params["key"])
                with inst._connect() as conn:
                    row = conn.execute("SELECT * FROM jobs WHERE idempotency_key=?", (key,)).fetchone()
                    if not row:
                        raise ValueError(f"Job '{key}' not found in jobs table")
                    conn.execute(
                        "INSERT INTO quarantined_jobs (original_job_id, idempotency_key, payload_json, reason, incident_id, quarantined_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (row["id"], row["idempotency_key"], row["payload_json"], "poison_crash_loop", incident_id, now_iso),
                    )
                    conn.execute("DELETE FROM jobs WHERE id=?", (row["id"],))
                    conn.commit()
                inst._emit_event("worker", "job_quarantined", {"job_key": key, "incident_id": incident_id})
                inst._emit_log("worker", "INFO", f"Quarantined job {key} for incident {incident_id}")
            elif action == "unquarantine_job":
                key = str(params["key"])
                with inst._connect() as conn:
                    qrow = conn.execute("SELECT * FROM quarantined_jobs WHERE idempotency_key=? ORDER BY id DESC LIMIT 1", (key,)).fetchone()
                    if qrow:
                        conn.execute(
                            "INSERT OR IGNORE INTO jobs (idempotency_key, order_id, payload_json, status, attempts, created_at) VALUES (?, 999, ?, 'poison', 0, ?)",
                            (qrow["idempotency_key"], qrow["payload_json"], now_iso),
                        )
                        conn.execute("DELETE FROM quarantined_jobs WHERE id=?", (qrow["id"],))
                        conn.commit()
            elif action == "replay_job":
                key = str(params["key"])
                with inst._connect() as conn:
                    qrow = conn.execute("SELECT * FROM quarantined_jobs WHERE idempotency_key=? ORDER BY id DESC LIMIT 1", (key,)).fetchone()
                    if not qrow:
                        raise ValueError(f"Quarantined job '{key}' not found")
                    if key in inst._processed_keys:
                        inst._emit_log("worker", "INFO", f"Replay skipped: idempotency_key {key} already processed")
                    else:
                        conn.execute(
                            "INSERT OR IGNORE INTO jobs (idempotency_key, order_id, payload_json, status, attempts, created_at) VALUES (?, 999, ?, 'pending', 0, ?)",
                            (qrow["idempotency_key"], qrow["payload_json"], now_iso),
                        )
                    conn.execute("DELETE FROM quarantined_jobs WHERE id=?", (qrow["id"],))
                    conn.commit()
                inst._emit_event("worker", "job_replayed", {"job_key": key})
            elif action == "scale_api":
                rep = int(params["replicas"])
                prev = inst.config["api_replicas"]
                inst.config["api_replicas"] = rep
                inst._save_config()
                inst._emit_event("api", "replica_count", {"previous": prev, "current": rep})
                inst._emit_log("api", "INFO", f"Scaled api replicas from {prev} to {rep}")
            elif action in ("start_service", "restart_service", "restart_db"):
                key_up = f"{service}_up"
                if key_up in inst.config:
                    inst.config[key_up] = True
                    inst._save_config()
                for c in inst._containers.values():
                    if c.service == service:
                        c.status = "running"
                        if action in ("restart_service", "restart_db"):
                            c.restarts += 1
                inst._emit_event(service, "container_status", {"status": "running", "action": action})
                inst._emit_log(service, "INFO", f"Service {service} {action} completed")
            elif action == "stop_service":
                key_up = f"{service}_up"
                if key_up in inst.config:
                    inst.config[key_up] = False
                    inst._save_config()
                inst._emit_event(service, "container_status", {"status": "down"})
