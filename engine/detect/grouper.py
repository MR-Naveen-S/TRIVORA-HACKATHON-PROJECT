"""Alert correlation and D23 incident grouper."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import time
from typing import Any, Optional

from engine.detect.depmap import DependencyMap
from engine.detect.spotter import Alert


@dataclass
class GroupedIncident:
    incident_id: str
    opened_at: float
    opened_iso: str
    priority: str               # P1 | P2 | P3
    root_candidate: str
    services: list[str]
    alert_ids: list[str]
    evidence_ids: list[str]
    reason: str
    possible_relation: str = ""
    alerts: list[Alert] = field(default_factory=list)


def _priority_for(alerts: list[Alert], depmap: DependencyMap) -> str:
    services = {a.service for a in alerts}
    metrics = {a.metric for a in alerts}
    if "db" in services or "container_status" in metrics or any(a.metric == "error_rate" and a.value >= 0.25 for a in alerts):
        return "P1"
    if "worker" in services or any(a.severity == "critical" for a in alerts):
        return "P2"
    return "P3"


class AlertGrouper:
    """Groups alerts into incidents using Decision D23 & CH9 rules."""

    def __init__(self, depmap: Optional[DependencyMap] = None, join_window_s: float = 30.0, dedup_window_s: float = 300.0) -> None:
        self.depmap = depmap or DependencyMap()
        self.join_window_s = join_window_s
        self.dedup_window_s = dedup_window_s
        self._inc_seq = 0
        self.active_incidents: list[GroupedIncident] = []
        self.closed_incident_ids: set[str] = set()
        self.grouping_records: list[dict[str, Any]] = []

    def mark_closed(self, incident_id: str) -> None:
        self.closed_incident_ids.add(incident_id)

    def ingest(self, alerts: list[Alert], now_ts: Optional[float] = None) -> list[GroupedIncident]:
        """Group incoming alerts into active or newly opened incidents.

        Returns list of newly opened GroupedIncidents in this call.
        """
        if not alerts:
            return []
        now = now_ts if now_ts is not None else time.time()
        opened_now: list[GroupedIncident] = []

        # Order alerts deepest-upstream first (db -> worker -> api -> gateway) so root service opens first
        order_rank = {"db": 0, "worker": 1, "api": 2, "gateway": 3}
        sorted_alerts = sorted(alerts, key=lambda a: order_rank.get(a.service, 9))
        open_incidents = [i for i in self.active_incidents if i.incident_id not in self.closed_incident_ids]
        anomalous_svcs = {a.service for a in sorted_alerts}
        for inc in open_incidents:
            if now - inc.opened_at <= self.join_window_s:
                anomalous_svcs.update(inc.services)

        for alert in sorted_alerts:
            matched_inc: Optional[GroupedIncident] = None
            join_reason = ""

            for inc in open_incidents:
                # Duplicate check within 5 min on same service & metric
                if alert.service in inc.services and (now - inc.opened_at) <= self.dedup_window_s:
                    matched_inc = inc
                    join_reason = f"duplicate/continued symptom on {alert.service}"
                    break

                # Join within 30s window only per D23
                if (now - inc.opened_at) <= self.join_window_s:
                    for existing_svc in inc.services:
                        if self.depmap.is_upstream_or_downstream(alert.service, existing_svc):
                            matched_inc = inc
                            upstream = (
                                existing_svc
                                if self.depmap.has_directed_path(alert.service, existing_svc)
                                else alert.service
                            )
                            join_reason = f"{upstream} upstream"
                            break
                        shared = self.depmap.shared_dependencies(alert.service, existing_svc)
                        if any(dep in anomalous_svcs for dep in shared):
                            matched_inc = inc
                            bad_dep = [d for d in shared if d in anomalous_svcs][0]
                            join_reason = f"{bad_dep} upstream"
                            break
                if matched_inc:
                    break

            if matched_inc is not None:
                if alert.id not in matched_inc.alert_ids:
                    matched_inc.alert_ids.append(alert.id)
                    matched_inc.alerts.append(alert)
                if alert.service not in matched_inc.services:
                    matched_inc.services.append(alert.service)
                for eid in alert.evidence_ids:
                    if eid not in matched_inc.evidence_ids:
                        matched_inc.evidence_ids.append(eid)
                matched_inc.root_candidate = self.depmap.root_hint(set(matched_inc.services))
                matched_inc.priority = _priority_for(matched_inc.alerts, self.depmap)
                if join_reason and "upstream" in join_reason:
                    matched_inc.reason = join_reason
                self._record_grouping(matched_inc)
            else:
                self._inc_seq += 1
                inc_id = f"inc_{self._inc_seq:04d}"
                possible_rel = ""
                # If another active incident exists within 30s but has no graph edge, note "possible relation"
                recent_others = [i for i in self.active_incidents if (now - i.opened_at) <= self.join_window_s]
                if recent_others:
                    possible_rel = f"possible relation to {recent_others[-1].incident_id} (no direct dependency edge)"
                inc = GroupedIncident(
                    incident_id=inc_id,
                    opened_at=now,
                    opened_iso=datetime.now(timezone.utc).isoformat(),
                    priority=_priority_for([alert], self.depmap),
                    root_candidate=alert.service,
                    services=[alert.service],
                    alert_ids=[alert.id],
                    evidence_ids=list(alert.evidence_ids),
                    reason=f"new symptom on {alert.service}: {alert.metric}",
                    possible_relation=possible_rel,
                    alerts=[alert],
                )
                self.active_incidents.append(inc)
                open_incidents.append(inc)
                opened_now.append(inc)
                self._record_grouping(inc)

        return opened_now

    def _record_grouping(self, inc: GroupedIncident) -> None:
        self.grouping_records = [r for r in self.grouping_records if r["incident_id"] != inc.incident_id]
        self.grouping_records.append({
            "incident_id": inc.incident_id,
            "alert_ids": list(inc.alert_ids),
            "evidence_ids": list(inc.evidence_ids),
            "reason": inc.reason,
            "possible_relation": inc.possible_relation,
        })
