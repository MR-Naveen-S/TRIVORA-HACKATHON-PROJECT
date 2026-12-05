"""Telemetry collectors (metrics sampler, journey probe, events & queue reader)."""

from __future__ import annotations

import hashlib
from typing import Any

from engine.telemetry.evidence import EvidenceItem, EvidenceStore
from victim.local_stack import VictimInstance


class TelemetryCollector:
    """Collects m_, l_, e_, j_, q_ telemetry into the immutable EvidenceStore."""

    def __init__(self, store: EvidenceStore) -> None:
        self.store = store
        self._seen_log_hashes: set[str] = set()
        self._seen_event_hashes: set[str] = set()
        self._seen_job_states: dict[str, str] = {}

    def collect(self, inst: VictimInstance) -> dict[str, Any]:
        metrics = inst.tick()
        journey = inst.run_journey_probe()
        ns = inst.namespace
        created: list[EvidenceItem] = []

        # 1. Per-service metric evidence (m_)
        for c in metrics["containers"]:
            m_data = {
                "container_id": c["id"],
                "status": c["status"],
                "health": c["health"],
                "cpu_pct": c["cpu_pct"],
                "mem_mb": c["mem_mb"],
                "mem_pct": c["mem_pct"],
                "restarts": c["restarts"],
                "rps": c["rps"],
                "p95_ms": c["p95_ms"],
                "error_rate": c["error_rate"],
                "queue_depth": metrics["queue_depth"],
                "db_connections": metrics["db_connections"],
                "db_up": metrics["db_up"],
            }
            created.append(self.store.add("m", "sampler", c["service"], m_data, namespace=ns, ts=metrics["ts"]))

        # 2. Journey probe evidence (j_)
        created.append(self.store.add("j", "probe", "gateway", journey, namespace=ns, ts=journey["ts"]))

        # 3. Logs (l_)
        for log in inst.get_recent_logs(limit=40):
            sig = hashlib.sha1(f"{ns}:{log['ts']}:{log['service']}:{log['message']}".encode()).hexdigest()[:12]
            if sig not in self._seen_log_hashes:
                self._seen_log_hashes.add(sig)
                created.append(self.store.add("l", "container_log", log["service"], log, namespace=ns, ts=log["ts"]))

        # 4. State change events (e_)
        for ev in inst.get_recent_events(limit=30):
            sig = hashlib.sha1(f"{ns}:{ev['ts']}:{ev['service']}:{ev['event']}:{ev['data']}".encode()).hexdigest()[:12]
            if sig not in self._seen_event_hashes:
                self._seen_event_hashes.add(sig)
                created.append(self.store.add("e", "event_tap", ev["service"], ev["data"], namespace=ns, ts=ev["ts"]))

        # 5. Queue job rows (q_) — capture poison/crashing/failed/pending head rows
        for row in inst.get_queue_rows(limit=15):
            key = str(row.get("idempotency_key", ""))
            state_sig = f"{key}:{row.get('status')}:{row.get('attempts')}"
            if key and self._seen_job_states.get(key) != state_sig and row.get("status") in ("crashing", "poison", "quarantined"):
                self._seen_job_states[key] = state_sig
                created.append(self.store.add("q", "queue_reader", "worker", row, namespace=ns))

        return {"metrics": metrics, "journey": journey, "evidence_added": [e.id for e in created]}
