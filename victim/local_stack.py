"""Local isolated victim & twin runtime (real SQLite + state dirs + simulated service metrics/logs)."""

from __future__ import annotations

import hashlib
import json
import os
import random
import shutil
import sqlite3
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from engine.config import ROOT_DIR, STATE_DIR

INIT_SQL_PATH = ROOT_DIR / "victim" / "db" / "init.sql"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class ContainerState:
    container_id: str
    name: str
    service: str
    namespace: str
    tier: str
    image_tag: str = "v1"
    status: str = "running"       # running | restarting | exited | unhealthy
    health: str = "healthy"       # healthy | degraded | unhealthy
    cpu_pct: float = 12.0
    cpu_limit: float = 100.0
    mem_mb: float = 64.0
    mem_limit_mb: float = 256.0
    restarts: int = 0
    rps: float = 18.0
    p95_ms: float = 28.0
    error_rate: float = 0.002
    net_rx_kbps: float = 42.0
    net_tx_kbps: float = 38.0
    started_at: float = field(default_factory=time.time)
    labels: dict[str, str] = field(default_factory=dict)


class VictimInstance:
    """Represents one isolated compose-like namespace (sentinel-prod or sentinel-twin)."""

    def __init__(self, namespace: str, state_dir: Path) -> None:
        self.namespace = namespace
        self.state_dir = state_dir
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.state_dir / "victim.db"
        self.config_path = self.state_dir / "config.json"
        self.snapshot_db_path = self.state_dir / "snapshot_good.db"
        self._lock = threading.RLock()

        # Configurable runtime flags & env (mirrors compose env + config.json)
        self.config: dict[str, Any] = {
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
        }
        self._leaked_mb: float = 0.0
        self._orders_failed_during_outage: int = 0
        self._logs: list[dict[str, Any]] = []
        self._events: list[dict[str, Any]] = []
        self._last_snapshot_ts: float = 0.0
        self._processed_keys: set[str] = set()
        self._containers: dict[str, ContainerState] = {}
        self._init_db()
        self._save_config()
        self._init_containers()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        return conn

    def _init_db(self) -> None:
        sql = INIT_SQL_PATH.read_text(encoding="utf-8")
        with self._connect() as conn:
            conn.executescript(sql)
            conn.execute(
                "INSERT OR IGNORE INTO users (id, username, created_at) VALUES (1, 'demo_user', ?)",
                (_now_iso(),),
            )
            # Load processed idempotency keys
            rows = conn.execute("SELECT idempotency_key FROM jobs WHERE status='processed'").fetchall()
            self._processed_keys = {r["idempotency_key"] for r in rows}
            conn.commit()
        self.save_good_snapshot()

    def _save_config(self) -> None:
        self.config_path.write_text(json.dumps(self.config, indent=2), encoding="utf-8")

    def _init_containers(self) -> None:
        ns = self.namespace
        self._containers = {
            f"{ns}-gateway-1": ContainerState(
                container_id=f"{ns}-gateway-1",
                name=f"{ns}-gateway-1",
                service="gateway",
                namespace=ns,
                tier="edge",
                image_tag="caddy:2.8",
                cpu_pct=6.5,
                mem_mb=32.0,
                mem_limit_mb=128.0,
                rps=18.0,
                p95_ms=31.0,
                labels={"com.sentinel.managed": "true", "service": "gateway", "namespace": ns, "tier": "edge"},
            ),
            f"{ns}-api-1": ContainerState(
                container_id=f"{ns}-api-1",
                name=f"{ns}-api-1",
                service="api",
                namespace=ns,
                tier="app",
                image_tag=str(self.config["api_image_tag"]),
                cpu_pct=18.0,
                mem_mb=82.0,
                mem_limit_mb=256.0,
                rps=18.0,
                p95_ms=26.0,
                labels={"com.sentinel.managed": "true", "service": "api", "namespace": ns, "tier": "app"},
            ),
            f"{ns}-db-1": ContainerState(
                container_id=f"{ns}-db-1",
                name=f"{ns}-db-1",
                service="db",
                namespace=ns,
                tier="data",
                image_tag="postgres:16",
                cpu_pct=11.0,
                mem_mb=110.0,
                mem_limit_mb=256.0,
                rps=32.0,
                p95_ms=6.5,
                labels={"com.sentinel.managed": "true", "service": "db", "namespace": ns, "tier": "data"},
            ),
            f"{ns}-worker-1": ContainerState(
                container_id=f"{ns}-worker-1",
                name=f"{ns}-worker-1",
                service="worker",
                namespace=ns,
                tier="worker",
                image_tag=str(self.config["worker_image_tag"]),
                cpu_pct=14.0,
                mem_mb=68.0,
                mem_limit_mb=256.0,
                rps=4.0,
                p95_ms=14.0,
                labels={"com.sentinel.managed": "true", "service": "worker", "namespace": ns, "tier": "worker"},
            ),
        }

    def save_good_snapshot(self) -> None:
        with self._lock:
            if self.db_path.exists():
                with sqlite3.connect(str(self.db_path)) as s_conn, sqlite3.connect(str(self.snapshot_db_path)) as d_conn:
                    s_conn.backup(d_conn)
                self._last_snapshot_ts = time.time()

    def _emit_log(self, service: str, level: str, message: str, trace_id: str | None = None, extra: dict | None = None) -> None:
        entry = {
            "ts": _now_iso(),
            "namespace": self.namespace,
            "service": service,
            "level": level,
            "trace_id": trace_id or uuid.uuid4().hex[:12],
            "message": message,
            **(extra or {}),
        }
        self._logs.append(entry)
        if len(self._logs) > 600:
            self._logs = self._logs[-600:]

    def _emit_event(self, service: str, event_type: str, data: dict[str, Any]) -> None:
        entry = {
            "ts": _now_iso(),
            "namespace": self.namespace,
            "service": service,
            "event": event_type,
            "data": {"event": event_type, **data},
        }
        self._events.append(entry)
        if len(self._events) > 300:
            self._events = self._events[-300:]

    def has_index(self, index_name: str = "idx_orders_user_id") -> bool:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT name FROM sqlite_master WHERE type='index' AND name=?", (index_name,)
            ).fetchone()
            return row is not None

    def get_state_hash(self) -> str:
        with self._lock:
            payload = {
                "config": self.config,
                "has_index": self.has_index(),
                "jobs_pending": self.get_queue_depth(),
                "quarantined": self.get_quarantined_count(),
            }
            return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:16]

    def get_fingerprint(self) -> str:
        with self._lock:
            payload = {
                "api_image": self.config["api_image_tag"],
                "worker_image": self.config["worker_image_tag"],
                "DB_POOL": self.config["DB_POOL"],
                "cache_unbounded": self.config["cache_unbounded"],
                "has_index": self.has_index(),
                "topology": "gateway->api->db<-worker",
            }
            return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:16]

    def get_queue_depth(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS c FROM jobs WHERE status IN ('pending', 'crashing', 'poison')").fetchone()
            return int(row["c"]) if row else 0

    def get_quarantined_count(self) -> int:
        with self._connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS c FROM quarantined_jobs").fetchone()
            return int(row["c"]) if row else 0

    def get_job_counts(self) -> dict[str, int]:
        with self._connect() as conn:
            created = int(conn.execute("SELECT COUNT(*) AS c FROM jobs").fetchone()["c"])
            processed = int(conn.execute("SELECT COUNT(*) AS c FROM jobs WHERE status='processed'").fetchone()["c"])
            pending = int(conn.execute("SELECT COUNT(*) AS c FROM jobs WHERE status IN ('pending','crashing','poison')").fetchone()["c"])
            quarantined = int(conn.execute("SELECT COUNT(*) AS c FROM quarantined_jobs").fetchone()["c"])
            return {
                "jobs_created": created + quarantined,
                "jobs_processed": processed,
                "jobs_quarantined": quarantined,
                "jobs_pending": pending,
            }

    def submit_job(self, idempotency_key: str, payload: dict[str, Any], order_id: int = 1) -> bool:
        """Insert a job idempotently. Returns True if newly created, False if duplicate key."""
        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT id FROM jobs WHERE idempotency_key=?", (idempotency_key,)
            ).fetchone()
            existing_q = conn.execute(
                "SELECT id FROM quarantined_jobs WHERE idempotency_key=?", (idempotency_key,)
            ).fetchone()
            if existing or existing_q or idempotency_key in self._processed_keys:
                return False
            conn.execute(
                "INSERT INTO jobs (idempotency_key, order_id, payload_json, status, attempts, created_at) VALUES (?, ?, ?, 'pending', 0, ?)",
                (idempotency_key, order_id, json.dumps(payload), _now_iso()),
            )
            conn.commit()
            return True

    def tick(self) -> dict[str, Any]:
        """Advance one simulation/runtime step: process jobs, update service metrics, emit logs."""
        with self._lock:
            now = time.time()
            db_up = bool(self.config["db_up"])
            api_up = bool(self.config["api_up"])
            worker_up = bool(self.config["worker_up"])
            replicas = max(1, int(self.config["api_replicas"]))
            load_mult = float(self.config["load_multiplier"])
            cache_leak = bool(self.config["cache_unbounded"])
            api_tag = str(self.config["api_image_tag"])
            db_pool = int(self.config["DB_POOL"])
            idx_ok = self.has_index()

            # Ensure replica containers match api_replicas
            desired_api = {f"{self.namespace}-api-{i}" for i in range(1, replicas + 1)}
            for cid in list(self._containers.keys()):
                if cid.startswith(f"{self.namespace}-api-") and cid not in desired_api:
                    del self._containers[cid]
            for cid in sorted(desired_api):
                if cid not in self._containers:
                    self._containers[cid] = ContainerState(
                        container_id=cid,
                        name=cid,
                        service="api",
                        namespace=self.namespace,
                        tier="app",
                        image_tag=api_tag,
                        labels={"com.sentinel.managed": "true", "service": "api", "namespace": self.namespace, "tier": "app"},
                    )

            # Generate normal order job if healthy
            if db_up and api_up:
                key = f"job-{int(now * 10)}-{uuid.uuid4().hex[:6]}"
                with self._connect() as conn:
                    conn.execute(
                        "INSERT INTO orders (user_id, item, amount_cents, status, created_at) VALUES (1, 'widget', 1999, 'created', ?)",
                        (_now_iso(),),
                    )
                    oid = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
                    conn.execute(
                        "INSERT OR IGNORE INTO jobs (idempotency_key, order_id, payload_json, status, attempts, created_at) VALUES (?, ?, ?, 'pending', 0, ?)",
                        (key, oid, json.dumps({"order_id": oid, "poison": False}), _now_iso()),
                    )
                    conn.commit()
            elif not db_up:
                self._orders_failed_during_outage += 1

            # Worker tick
            worker_c = self._containers[f"{self.namespace}-worker-1"]
            if not worker_up:
                worker_c.status = "exited"
                worker_c.health = "unhealthy"
            elif not db_up:
                worker_c.status = "running"
                worker_c.health = "degraded"
                worker_c.error_rate = 0.85
                self._emit_log("worker", "ERROR", "psycopg.OperationalError: connection refused to db:5432")
            else:
                with self._connect() as conn:
                    rows = conn.execute(
                        "SELECT * FROM jobs WHERE status IN ('pending', 'crashing', 'poison') ORDER BY id ASC LIMIT 4"
                    ).fetchall()
                    poison_hit = False
                    for row in rows:
                        key = row["idempotency_key"]
                        payload = json.loads(row["payload_json"])
                        if key in self._processed_keys:
                            conn.execute("UPDATE jobs SET status='processed', processed_at=? WHERE id=?", (_now_iso(), row["id"]))
                            continue
                        if payload.get("poison") or row["status"] == "poison":
                            poison_hit = True
                            attempts = int(row["attempts"]) + 1
                            conn.execute(
                                "UPDATE jobs SET status='crashing', attempts=?, last_error=? WHERE id=?",
                                (attempts, "ZeroDivisionError: poison payload corrupt decimal", row["id"]),
                            )
                            worker_c.restarts += 1
                            worker_c.status = "restarting"
                            worker_c.health = "unhealthy"
                            worker_c.error_rate = 0.78
                            worker_c.cpu_pct = 55.0 + random.uniform(0, 12)
                            self._emit_log(
                                "worker",
                                "ERROR",
                                f"Worker crash-loop on job key={key}: Unhandled ZeroDivisionError in payload parser (attempt={attempts})",
                            )
                            break
                        else:
                            self._processed_keys.add(key)
                            conn.execute(
                                "UPDATE jobs SET status='processed', processed_at=? WHERE id=?",
                                (_now_iso(), row["id"]),
                            )
                    conn.commit()
                    if not poison_hit:
                        worker_c.status = "running"
                        worker_c.health = "healthy"
                        worker_c.error_rate = 0.002
                        worker_c.cpu_pct = 13.0 + random.uniform(-2, 3)

            # DB state
            db_c = self._containers[f"{self.namespace}-db-1"]
            if not db_up:
                db_c.status = "exited"
                db_c.health = "unhealthy"
                db_c.cpu_pct = 0.0
                db_c.rps = 0.0
                db_c.error_rate = 1.0
            else:
                db_c.status = "running"
                db_c.health = "degraded" if not idx_ok else "healthy"
                db_c.cpu_pct = (78.0 if not idx_ok else 11.0) + random.uniform(-2, 3)
                db_c.rps = (18.0 * load_mult) * 1.6
                db_c.p95_ms = 180.0 if not idx_ok else 6.5
                db_c.error_rate = 0.0

            # API state (across replicas)
            base_rps = 18.0 * load_mult
            per_replica_rps = base_rps / replicas
            if cache_leak:
                self._leaked_mb = min(195.0, self._leaked_mb + 11.5)
            else:
                self._leaked_mb = max(0.0, self._leaked_mb - 14.0)

            for cid, c in self._containers.items():
                if c.service != "api":
                    continue
                c.image_tag = api_tag
                if not api_up:
                    c.status = "exited"
                    c.health = "unhealthy"
                    c.rps = 0.0
                    c.error_rate = 1.0
                    continue
                c.status = "running"
                c.rps = round(per_replica_rps + random.uniform(-0.8, 0.8), 2)
                c.mem_mb = round(min(c.mem_limit_mb, 82.0 + self._leaked_mb + random.uniform(-1.5, 1.5)), 2)

                err = 0.002
                p95 = 26.0
                cpu = 16.0 + (per_replica_rps * 1.2)
                if not db_up:
                    err = 0.96
                    p95 = 420.0
                    self._emit_log("api", "ERROR", "GET /orders HTTP 503: database connection refused (db:5432)")
                elif api_tag != "v1":
                    err = 0.44
                    p95 = 165.0
                    self._emit_log("api", "ERROR", f"POST /orders HTTP 500: KeyError 'currency_v2' in release {api_tag}")
                elif db_pool <= 1:
                    err = 0.14
                    p95 = 480.0 + random.uniform(0, 45)
                    self._emit_log("api", "WARN", "DB_POOL=1 exhausted; acquire timeout after 450ms")
                elif not idx_ok:
                    p95 = 360.0 + random.uniform(0, 40)
                    self._emit_log("api", "WARN", "Slow query on orders(user_id): 342ms full table scan")
                elif per_replica_rps > 40.0:
                    p95 = 290.0 + (per_replica_rps - 40.0) * 4.5
                    cpu = min(98.0, 72.0 + (per_replica_rps - 40.0) * 0.5)
                    err = 0.06 if per_replica_rps > 65 else 0.01
                    self._emit_log("api", "WARN", f"High request concurrency rps={c.rps:.1f} on single replica")
                elif self._leaked_mb > 140.0:
                    c.restarts += 1
                    self._leaked_mb = 20.0
                    err = 0.12
                    self._emit_log("api", "ERROR", "OOMKilled (exit 137) due to unbounded cache growth")

                c.error_rate = round(err, 4)
                c.p95_ms = round(p95 + random.uniform(-2, 3), 2)
                c.cpu_pct = round(min(99.0, cpu + random.uniform(-1.5, 2.0)), 2)
                c.health = "unhealthy" if (err > 0.10 or not db_up or c.restarts > 0 and self._leaked_mb > 100) else ("degraded" if p95 > 120 or self._leaked_mb > 45 else "healthy")

            # Gateway mirrors aggregate API
            gw = self._containers[f"{self.namespace}-gateway-1"]
            api_nodes = [c for c in self._containers.values() if c.service == "api"]
            gw.rps = round(sum(c.rps for c in api_nodes), 2)
            gw.p95_ms = round((max((c.p95_ms for c in api_nodes), default=26.0)) + 4.0, 2)
            gw.error_rate = round(sum(c.error_rate for c in api_nodes) / max(1, len(api_nodes)), 4)
            gw.health = "unhealthy" if gw.error_rate > 0.10 else ("degraded" if gw.p95_ms > 130 else "healthy")

            # Emit healthy baseline structured logs so Log Explorer is populated continuously
            if db_up and api_up and gw.error_rate < 0.05 and len(self._logs) < 40 or int(now) % 2 == 0:
                tid = uuid.uuid4().hex[:12]
                self._emit_log("gateway", "INFO", f"GET /orders HTTP 200 latency={gw.p95_ms:.1f}ms upstream=api:8000", trace_id=tid)
                self._emit_log("api", "INFO", f"POST /orders committed user_id=1 pool={db_pool} rps={gw.rps:.1f}", trace_id=tid)
                if worker_c.status == "running":
                    self._emit_log("worker", "INFO", f"Processed batch ok queue_depth={self.get_queue_depth()}", trace_id=tid)

            return self.get_metrics()

    def run_journey_probe(self) -> dict[str, Any]:
        """Execute synthetic login -> order -> read probe against this instance."""
        with self._lock:
            t0 = time.perf_counter()
            if not self.config["gateway_up"] or not self.config["api_up"] or not self.config["db_up"]:
                return {
                    "ok": False,
                    "step": "order",
                    "latency_ms": round((time.perf_counter() - t0) * 1000 + 380.0, 2),
                    "error": "upstream unavailable",
                    "ts": _now_iso(),
                }
            if self.config["api_image_tag"] != "v1":
                return {
                    "ok": False,
                    "step": "order",
                    "latency_ms": 185.0,
                    "error": "HTTP 500 from api v2",
                    "ts": _now_iso(),
                }
            with self._connect() as conn:
                user = conn.execute("SELECT id FROM users WHERE username='demo_user'").fetchone()
                if not user:
                    return {"ok": False, "step": "login", "latency_ms": 12.0, "error": "user missing", "ts": _now_iso()}
                orders = conn.execute("SELECT id FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 5", (user["id"],)).fetchall()
            api_nodes = [c for c in self._containers.values() if c.service == "api"]
            avg_p95 = sum(c.p95_ms for c in api_nodes) / max(1, len(api_nodes))
            worker_c = self._containers[f"{self.namespace}-worker-1"]
            ok = len(orders) > 0 and avg_p95 < 260.0 and worker_c.status != "restarting"
            return {
                "ok": ok,
                "step": "read" if ok else ("worker_queue" if worker_c.status == "restarting" else "latency_slo"),
                "latency_ms": round(avg_p95, 2),
                "error": "" if ok else ("worker crash-looping" if worker_c.status == "restarting" else f"high latency {avg_p95:.1f}ms"),
                "ts": _now_iso(),
            }

    def get_metrics(self) -> dict[str, Any]:
        with self._lock:
            api_nodes = [c for c in self._containers.values() if c.service == "api"]
            gw = self._containers[f"{self.namespace}-gateway-1"]
            db = self._containers[f"{self.namespace}-db-1"]
            worker = self._containers[f"{self.namespace}-worker-1"]
            counts = self.get_job_counts()
            return {
                "namespace": self.namespace,
                "ts": _now_iso(),
                "rps": round(gw.rps, 2),
                "p95_ms": round(sum(c.p95_ms for c in api_nodes) / max(1, len(api_nodes)), 2),
                "error_rate": round(sum(c.error_rate for c in api_nodes) / max(1, len(api_nodes)), 4),
                "queue_depth": counts["jobs_pending"],
                "db_connections": int(self.config["DB_POOL"]) if self.config["db_up"] else 0,
                "jobs_created": counts["jobs_created"],
                "jobs_processed": counts["jobs_processed"],
                "jobs_quarantined": counts["jobs_quarantined"],
                "worker_restarts": worker.restarts,
                "db_up": 1 if db.status == "running" else 0,
                "api_mem_mb": round(max((c.mem_mb for c in api_nodes), default=0.0), 2),
                "db_cpu_pct": round(db.cpu_pct, 2),
                "containers": [
                    {
                        "id": c.container_id,
                        "name": c.name,
                        "service": c.service,
                        "namespace": c.namespace,
                        "tier": c.tier,
                        "status": c.status,
                        "health": c.health,
                        "cpu_pct": c.cpu_pct,
                        "cpu_limit": c.cpu_limit,
                        "mem_mb": c.mem_mb,
                        "mem_limit_mb": c.mem_limit_mb,
                        "mem_pct": round((c.mem_mb / c.mem_limit_mb) * 100.0, 1),
                        "restarts": c.restarts,
                        "uptime_s": int(time.time() - c.started_at),
                        "image_tag": c.image_tag,
                        "replicas": int(self.config["api_replicas"]) if c.service == "api" else 1,
                        "rps": c.rps,
                        "p95_ms": c.p95_ms,
                        "error_rate": c.error_rate,
                        "net_rx_kbps": c.net_rx_kbps,
                        "net_tx_kbps": c.net_tx_kbps,
                        "labels": c.labels,
                    }
                    for c in self._containers.values()
                ],
            }

    def get_recent_logs(self, limit: int = 80) -> list[dict[str, Any]]:
        with self._lock:
            return list(self._logs[-limit:])

    def get_recent_events(self, limit: int = 40) -> list[dict[str, Any]]:
        with self._lock:
            return list(self._events[-limit:])

    def get_queue_rows(self, limit: int = 25) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM jobs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
            qrows = conn.execute("SELECT * FROM quarantined_jobs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
            out = [dict(r) for r in rows]
            for q in qrows:
                d = dict(q)
                d["status"] = "quarantined"
                out.append(d)
            return out


class RuntimeCluster:
    """Holds both sentinel-prod and sentinel-twin isolated instances."""

    def __init__(self, base_state_dir: Path | None = None) -> None:
        self.base_state_dir = base_state_dir or STATE_DIR
        self.prod = VictimInstance("sentinel-prod", self.base_state_dir / "prod")
        self.twin = VictimInstance("sentinel-twin", self.base_state_dir / "twin")

    def get(self, namespace: str) -> VictimInstance:
        if namespace == "sentinel-twin":
            return self.twin
        return self.prod


_DEFAULT_CLUSTER: Optional[RuntimeCluster] = None


def get_cluster() -> RuntimeCluster:
    global _DEFAULT_CLUSTER
    if _DEFAULT_CLUSTER is None:
        _DEFAULT_CLUSTER = RuntimeCluster()
    return _DEFAULT_CLUSTER
