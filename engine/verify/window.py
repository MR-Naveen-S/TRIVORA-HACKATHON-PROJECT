"""Application-level recovery verification window (CH5, Plan §4.8)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from victim.local_stack import VictimInstance


@dataclass
class VerifySample:
    idx: int
    ts: str
    service_healthy: bool
    journey_ok: bool
    primary_ok: bool
    no_regression: bool
    no_new_incident: bool
    good: bool
    p95_ms: float
    error_rate: float
    queue_depth: int


@dataclass
class VerifyResult:
    passed: bool
    rollback_triggered: bool
    reason: str
    conditions: dict[str, bool]
    samples: list[VerifySample] = field(default_factory=list)
    good_ratio: float = 0.0
    last_4_good: bool = False


def run_verify_window(
    inst: VictimInstance,
    root_service: str,
    symptom_class: str,
    baseline_p95: float = 35.0,
    baseline_mem: float = 90.0,
    num_samples: int = 6,
    has_new_p1_p2: bool = False,
) -> VerifyResult:
    """Evaluate all 6 CH5 recovery conditions over `num_samples` ticks."""
    samples: list[VerifySample] = []
    baseline_restarts = int(inst.get_metrics().get("worker_restarts", 0))
    prev_mem = float(inst.get_metrics().get("api_mem_mb", baseline_mem))
    rollback_streak = 0
    rollback_triggered = False

    for idx in range(num_samples):
        m = inst.tick()
        j = inst.run_journey_probe()

        # Condition 1: affected service health passes
        svc_containers = [c for c in m["containers"] if c["service"] == root_service]
        svc_healthy = bool(svc_containers) and all(c["status"] == "running" and c["health"] != "unhealthy" for c in svc_containers)

        # Condition 2: journey probe passes
        journey_ok = bool(j["ok"])

        # Condition 3: primary symptom within threshold
        err = float(m["error_rate"])
        p95 = float(m["p95_ms"])
        qd = int(m["queue_depth"])
        cur_mem = float(m["api_mem_mb"])
        restarts_delta = int(m["worker_restarts"]) - baseline_restarts
        mem_slope_pct = ((cur_mem - prev_mem) / max(1.0, prev_mem)) * 100.0
        prev_mem = cur_mem

        if symptom_class == "memory_leak":
            # Compare against baseline with tolerance for ±2 MB runtime jitter
            primary_ok = cur_mem <= baseline_mem * 1.25 and (cur_mem - prev_mem) < 4.0
            rb_hit = (cur_mem - prev_mem) > 5.0 or not journey_ok
        elif symptom_class == "bad_deploy":
            primary_ok = err <= 0.02
            rb_hit = err > 0.05
        elif symptom_class in ("pool_starved", "slow_query", "traffic_spike"):
            primary_ok = p95 <= max(120.0, baseline_p95 * 2.5)
            rb_hit = p95 > max(220.0, baseline_p95 * 4.0)
        elif symptom_class == "worker_poison_job":
            primary_ok = restarts_delta == 0 and qd <= 6
            rb_hit = restarts_delta > 0
        elif symptom_class == "service_down":
            primary_ok = bool(m["db_up"]) and err <= 0.02
            rb_hit = (not m["db_up"]) or err > 0.05
        else:
            primary_ok = svc_healthy and err <= 0.02
            rb_hit = err > 0.10

        if rb_hit:
            rollback_streak += 1
            if (symptom_class == "worker_poison_job" and restarts_delta > 0) or rollback_streak >= 3:
                rollback_triggered = True
        else:
            rollback_streak = 0

        # Condition 4: no material regression (> 1.5x / hard ceiling)
        no_reg = (err <= 0.05) and (p95 <= max(150.0, baseline_p95 * 3.0))
        # Condition 5: no new P1/P2 incident
        no_new = not has_new_p1_p2

        good = svc_healthy and journey_ok and primary_ok and no_reg and no_new
        samples.append(VerifySample(
            idx=idx + 1,
            ts=m["ts"],
            service_healthy=svc_healthy,
            journey_ok=journey_ok,
            primary_ok=primary_ok,
            no_regression=no_reg,
            no_new_incident=no_new,
            good=good,
            p95_ms=p95,
            error_rate=err,
            queue_depth=qd,
        ))

    good_count = sum(1 for s in samples if s.good)
    good_ratio = round(good_count / max(1, len(samples)), 3)
    last_4_good = len(samples) >= 4 and all(s.good for s in samples[-4:])

    conds = {
        "affected_service_health_passes": all(s.service_healthy for s in samples[-4:]),
        "journey_probe_passes": all(s.journey_ok for s in samples[-4:]),
        "primary_symptom_within_threshold": all(s.primary_ok for s in samples[-4:]),
        "supporting_metrics_no_regression": all(s.no_regression for s in samples[-4:]),
        "no_new_p1_p2_incident": not has_new_p1_p2,
        "sample_rule_83pct_and_last_4_good": (good_ratio >= 0.83) and last_4_good,
    }
    passed = all(conds.values()) and (not rollback_triggered)

    if passed:
        reason = f"Verification passed ({good_count}/{len(samples)} good, last 4 consecutive good)"
    else:
        failed_c = [k for k, v in conds.items() if not v]
        reason = f"Verification failed: {failed_c}"

    return VerifyResult(
        passed=passed,
        rollback_triggered=rollback_triggered,
        reason=reason,
        conditions=conds,
        samples=samples,
        good_ratio=good_ratio,
        last_4_good=last_4_good,
    )
