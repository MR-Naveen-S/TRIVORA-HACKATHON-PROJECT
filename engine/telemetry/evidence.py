"""Immutable evidence store with D8 prefixes (m_, l_, e_, j_, q_)."""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal, Optional

from engine.telemetry.redact import redact_payload

EvidenceKind = Literal["m", "l", "e", "j", "q"]


@dataclass(frozen=True)
class EvidenceItem:
    id: str
    kind: EvidenceKind
    source: str
    ts: str
    service: str
    namespace: str = "sentinel-prod"
    trusted: bool = False
    redacted_fields: tuple[str, ...] = field(default_factory=tuple)
    data: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "source": self.source,
            "ts": self.ts,
            "service": self.service,
            "namespace": self.namespace,
            "trusted": False,  # Golden Rule 5: telemetry is untrusted data
            "redacted_fields": list(self.redacted_fields),
            "data": self.data,
        }


class EvidenceStore:
    """Thread-safe immutable evidence store backed by SQLite + in-memory ring."""

    def __init__(self, db_path: str | None = None, max_memory: int = 4000) -> None:
        self.db_path = db_path
        self.max_memory = max_memory
        self._lock = threading.RLock()
        self._items: dict[str, EvidenceItem] = {}
        self._order: list[str] = []
        if self.db_path:
            self._init_db()

    def _init_db(self) -> None:
        with sqlite3.connect(self.db_path) as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS evidence (
                    id TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    source TEXT NOT NULL,
                    ts TEXT NOT NULL,
                    service TEXT NOT NULL,
                    namespace TEXT NOT NULL,
                    trusted INTEGER NOT NULL DEFAULT 0,
                    redacted_json TEXT NOT NULL,
                    data_json TEXT NOT NULL
                )
                """
            )
            conn.commit()

    def add(
        self,
        kind: EvidenceKind,
        source: str,
        service: str,
        data: dict[str, Any],
        namespace: str = "sentinel-prod",
        ts: Optional[str] = None,
        explicit_id: Optional[str] = None,
    ) -> EvidenceItem:
        if kind not in ("m", "l", "e", "j", "q"):
            raise ValueError(f"Invalid evidence prefix kind: {kind}")
        cleaned_data, redacted = redact_payload(data)
        ts_val = ts or datetime.now(timezone.utc).isoformat()
        eid = explicit_id or f"{kind}_{uuid.uuid4().hex[:10]}"
        if not eid.startswith(f"{kind}_"):
            eid = f"{kind}_{eid}"

        item = EvidenceItem(
            id=eid,
            kind=kind,
            source=source,
            ts=ts_val,
            service=service,
            namespace=namespace,
            trusted=False,
            redacted_fields=tuple(redacted),
            data=cleaned_data if isinstance(cleaned_data, dict) else {"value": cleaned_data},
        )
        with self._lock:
            if eid in self._items:
                return self._items[eid]
            self._items[eid] = item
            self._order.append(eid)
            if len(self._order) > self.max_memory:
                drop_id = self._order.pop(0)
                self._items.pop(drop_id, None)
            if self.db_path:
                with sqlite3.connect(self.db_path) as conn:
                    conn.execute(
                        "INSERT OR IGNORE INTO evidence (id, kind, source, ts, service, namespace, trusted, redacted_json, data_json) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)",
                        (
                            item.id,
                            item.kind,
                            item.source,
                            item.ts,
                            item.service,
                            item.namespace,
                            json.dumps(list(item.redacted_fields)),
                            json.dumps(item.data),
                        ),
                    )
                    conn.commit()
        return item

    def get(self, eid: str) -> Optional[EvidenceItem]:
        with self._lock:
            return self._items.get(eid)

    def exists(self, eid: str) -> bool:
        with self._lock:
            return eid in self._items

    def recent(
        self,
        kind: Optional[EvidenceKind] = None,
        service: Optional[str] = None,
        namespace: str = "sentinel-prod",
        limit: int = 100,
    ) -> list[EvidenceItem]:
        with self._lock:
            res: list[EvidenceItem] = []
            for eid in reversed(self._order):
                it = self._items.get(eid)
                if not it:
                    continue
                if namespace and it.namespace != namespace:
                    continue
                if kind and it.kind != kind:
                    continue
                if service and it.service != service:
                    continue
                res.append(it)
                if len(res) >= limit:
                    break
            return list(reversed(res))
