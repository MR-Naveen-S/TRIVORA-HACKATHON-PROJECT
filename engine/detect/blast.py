"""Blast radius estimation (D9) and consumer RPS exposure for dependency UI (CH11)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from engine.detect.depmap import DependencyMap


@dataclass
class BlastEstimate:
    service: str
    action: str
    blast_radius: float
    total_rps: float
    affected_rps: float
    inbound_rps_per_consumer: dict[str, float]
    affected_services: list[str]
    reason: str


def estimate_blast_radius(
    service: str,
    action: str,
    metrics: dict[str, Any] | None = None,
    depmap: DependencyMap | None = None,
) -> BlastEstimate:
    """Compute conservative blast radius in [0, 1].

    Per D9: api and gateway actions have blast ~ 1.0 (always human).
    worker actions (quarantine_job) are scoped to background queue (low blast).
    """
    dm = depmap or DependencyMap()
    containers = (metrics or {}).get("containers", [])
    rps_by_svc: dict[str, float] = {}
    for c in containers:
        svc = str(c["service"])
        rps_by_svc[svc] = rps_by_svc.get(svc, 0.0) + float(c.get("rps", 0.0))

    gw_rps = rps_by_svc.get("gateway", 18.0) or 18.0
    api_rps = rps_by_svc.get("api", 18.0) or 18.0
    worker_rps = rps_by_svc.get("worker", 4.0) or 4.0
    total_rps = round(gw_rps + worker_rps, 2)

    inbound_per_consumer: dict[str, float] = {
        "gateway->api": round(gw_rps, 2),
        "api->db": round(api_rps * 1.4, 2),
        "worker->db": round(worker_rps, 2),
    }

    direct, indirect = dm.all_affected_from_root(service)
    affected = [service] + direct + indirect

    if service in ("api", "gateway"):
        blast = 1.0
        affected_rps = round(gw_rps, 2)
        reason = f"Synchronous user-facing tier ({service}) impacts ~100% of live API/gateway traffic"
    elif service == "db":
        blast = 0.95
        affected_rps = round(total_rps, 2)
        reason = "Shared data tier impacts both synchronous API requests and background worker"
    else:
        # worker action
        if action == "quarantine_job":
            blast = round(min(0.18, worker_rps / max(1.0, total_rps)), 3)
            affected_rps = round(worker_rps, 2)
            reason = "Single-job quarantine in async worker leaves synchronous API traffic untouched"
        else:
            blast = 0.25
            affected_rps = round(worker_rps, 2)
            reason = "Asynchronous worker service action; synchronous gateway/API traffic unaffected"

    return BlastEstimate(
        service=service,
        action=action,
        blast_radius=blast,
        total_rps=total_rps,
        affected_rps=affected_rps,
        inbound_rps_per_consumer=inbound_per_consumer,
        affected_services=affected,
        reason=reason,
    )
