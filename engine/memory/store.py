"""Operational knowledge base (top-3 similar incidents, past failures, scoreboard metrics)."""

from __future__ import annotations

import threading
from typing import Any


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a and not b:
        return 0.0
    u = a | b
    return len(a & b) / len(u) if u else 0.0


class IncidentMemoryStore:
    """Stores past incident outcomes for bundle enrichment (T20) and scoreboard KPIs (T18)."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.records: list[dict[str, Any]] = []

    def add_record(self, rec: dict[str, Any]) -> None:
        with self._lock:
            self.records = [r for r in self.records if r.get("incident_id") != rec.get("incident_id")]
            self.records.append(rec)

    def similar_incidents(self, signature_tokens: list[str], limit: int = 3) -> list[dict[str, Any]]:
        target = set(signature_tokens)
        with self._lock:
            scored = []
            for r in self.records:
                sim = _jaccard(target, set(r.get("signature_tokens", [])))
                if sim > 0.0:
                    scored.append((sim, r))
            scored.sort(key=lambda x: x[0], reverse=True)
            return [
                {
                    "incident_id": r["incident_id"],
                    "similarity": round(sim, 3),
                    "root_service": r.get("root_service"),
                    "action": r.get("action"),
                    "outcome": r.get("outcome"),
                }
                for sim, r in scored[:limit]
            ]

    def recent_failures(self, root_service: str, action: str, limit: int = 3) -> list[dict[str, Any]]:
        with self._lock:
            fails = [
                r for r in reversed(self.records)
                if r.get("root_service") == root_service
                and r.get("action") == action
                and r.get("outcome") in ("failed", "rolled_back", "escalated")
            ]
            return fails[:limit]

    def scoreboard(self) -> dict[str, Any]:
        with self._lock:
            total = len(self.records)
            if total == 0:
                return {
                    "incidents_total": 0,
                    "auto_healed_count": 0,
                    "auto_healed_pct": 0.0,
                    "mttd_s": 0.0,
                    "mttr_s": 0.0,
                    "time_to_durable_s": 0.0,
                    "rollbacks": 0,
                    "autonomy_precision": 1.0,
                    "usd_per_incident": 0.0,
                }
            auto_runs = [r for r in self.records if r.get("autonomous")]
            auto_ok = [r for r in auto_runs if r.get("outcome") == "resolved" and r.get("durable") is not False]
            mttds = [float(r.get("mttd_s", 0.0)) for r in self.records if r.get("mttd_s") is not None]
            mttrs = [float(r.get("mttr_s", 0.0)) for r in self.records if r.get("mttr_s") is not None]
            durs = [float(r.get("time_to_durable_s", 0.0)) for r in self.records if r.get("time_to_durable_s") is not None]
            rollbacks = sum(int(r.get("rollbacks", 0)) for r in self.records)
            costs = [float(r.get("cost_usd", 0.0)) for r in self.records]
            return {
                "incidents_total": total,
                "auto_healed_count": len(auto_ok),
                "auto_healed_pct": round((len(auto_ok) / total) * 100.0, 1),
                "mttd_s": round(sum(mttds) / max(1, len(mttds)), 2),
                "mttr_s": round(sum(mttrs) / max(1, len(mttrs)), 2),
                "time_to_durable_s": round(sum(durs) / max(1, len(durs)), 2),
                "rollbacks": rollbacks,
                "autonomy_precision": round(len(auto_ok) / len(auto_runs), 3) if auto_runs else 1.0,
                "usd_per_incident": round(sum(costs) / total, 4),
            }
