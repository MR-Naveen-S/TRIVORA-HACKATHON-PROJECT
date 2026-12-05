"""Durability soak on twin after verification (D5, CH5, CH6)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from victim.local_stack import VictimInstance


@dataclass
class SoakResult:
    durable: bool
    symptom_class: str
    business_balanced: bool
    job_counts: dict[str, int]
    relapse_detected: bool
    reason: str


def run_durability_soak(
    twin: VictimInstance,
    symptom_class: str,
    ticks: int = 5,
    baseline_p95: float = 35.0,
) -> SoakResult:
    """Verify fix holds on twin under continued load without relapse (D5)."""
    baseline_restarts = int(twin.get_metrics().get("worker_restarts", 0))
    mem_samples: list[float] = []
    relapse = False
    reason = "Durability soak passed"

    for _ in range(ticks):
        m = twin.tick()
        j = twin.run_journey_probe()
        mem_samples.append(float(m.get("api_mem_mb", 0.0)))
        if symptom_class == "bad_deploy" and float(m.get("error_rate", 0.0)) > 0.03:
            relapse = True
            reason = "error_rate relapsed > 3% during soak"
        elif symptom_class == "worker_poison_job" and int(m.get("worker_restarts", 0)) > baseline_restarts:
            relapse = True
            reason = "worker restarted during soak"
        elif symptom_class in ("pool_starved", "slow_query", "traffic_spike") and float(m.get("p95_ms", 0.0)) > max(140.0, baseline_p95 * 2.0):
            relapse = True
            reason = f"p95_ms relapsed to {m['p95_ms']}"
        elif symptom_class == "service_down" and not m.get("db_up", 0):
            relapse = True
            reason = "db went down during soak"
        elif not j["ok"]:
            relapse = True
            reason = f"journey failed during soak: {j['error']}"

    if symptom_class == "memory_leak" and len(mem_samples) >= 3:
        if mem_samples[-1] - mem_samples[0] > 8.0:
            relapse = True
            reason = f"memory slope relapsed (+{mem_samples[-1] - mem_samples[0]:.1f} MB)"

    counts = twin.get_job_counts()
    # Business count balance (CH6): created == processed + quarantined + pending
    balanced = counts["jobs_created"] == (counts["jobs_processed"] + counts["jobs_quarantined"] + counts["jobs_pending"])
    if symptom_class == "worker_poison_job" and not balanced:
        relapse = True
        reason = f"F5 job accounting mismatch: {counts}"

    return SoakResult(
        durable=not relapse,
        symptom_class=symptom_class,
        business_balanced=balanced,
        job_counts=counts,
        relapse_detected=relapse,
        reason=reason,
    )
