"""Audit trail for all execution and undo operations."""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional


@dataclass
class AuditRecord:
    audit_id: str
    ts: str
    incident_id: str
    namespace: str
    action: str
    service: str
    params: dict[str, Any]
    plan_hash: str
    actor: str
    status: str         # executed | denied | rolled_back | failed
    detail: str


class AuditLog:
    def __init__(self, db_path: Optional[str] = None) -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self.records: list[AuditRecord] = []
        if self.db_path:
            with sqlite3.connect(self.db_path) as conn:
                conn.execute("PRAGMA journal_mode=WAL;")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS audit (
                        audit_id TEXT PRIMARY KEY,
                        ts TEXT NOT NULL,
                        incident_id TEXT NOT NULL,
                        namespace TEXT NOT NULL,
                        action TEXT NOT NULL,
                        service TEXT NOT NULL,
                        params_json TEXT NOT NULL,
                        plan_hash TEXT NOT NULL,
                        actor TEXT NOT NULL,
                        status TEXT NOT NULL,
                        detail TEXT NOT NULL
                    )
                    """
                )
                conn.commit()

    def record(
        self,
        incident_id: str,
        namespace: str,
        action: str,
        service: str,
        params: dict[str, Any],
        plan_hash: str,
        actor: str,
        status: str,
        detail: str = "",
    ) -> AuditRecord:
        rec = AuditRecord(
            audit_id=f"aud_{uuid.uuid4().hex[:10]}",
            ts=datetime.now(timezone.utc).isoformat(),
            incident_id=incident_id,
            namespace=namespace,
            action=action,
            service=service,
            params=params,
            plan_hash=plan_hash,
            actor=actor,
            status=status,
            detail=detail,
        )
        with self._lock:
            self.records.append(rec)
            if self.db_path:
                with sqlite3.connect(self.db_path) as conn:
                    conn.execute(
                        "INSERT INTO audit VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (
                            rec.audit_id,
                            rec.ts,
                            rec.incident_id,
                            rec.namespace,
                            rec.action,
                            rec.service,
                            json.dumps(rec.params),
                            rec.plan_hash,
                            rec.actor,
                            rec.status,
                            rec.detail,
                        ),
                    )
                    conn.commit()
        return rec
