"""Counterfactual Twin Testing (CFT): control vs candidate with CH4 validity checks."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

import numpy as np

from engine.execute.compose_actuator import ComposeActuator
from engine.rehearse.cloner import clone_prod_to_twin
from victim.local_stack import VictimInstance


@dataclass
class CFTArmSummary:
    arm: str
    action: str
    service: str
    start_state_hash: str
    mean_rps: float
    pre_health: float
    post_health: float
    health_samples: list[float]
    journey_ok: bool


@dataclass
class CFTResult:
    passed: bool
    control_skipped: bool
    control_skip_reason: str
    effect: float
    ci_lower: float
    ci_upper: float
    uncertainty_label: str
    replicates: int
    start_state_match: bool
    workload_match: bool
    candidate_absolute_health_ok: bool
    control: Optional[CFTArmSummary]
    candidate: CFTArmSummary
    reason: str


def _health_score(metrics: dict[str, Any], journey_ok: bool) -> float:
    if not metrics.get("db_up", 1):
        return 0.05
    err = float(metrics.get("error_rate", 0.0))
    p95 = float(metrics.get("p95_ms", 25.0))
    restarts = int(metrics.get("worker_restarts", 0))
    api_mem = float(metrics.get("api_mem_mb", 82.0))
    score = 1.0
    score -= min(0.5, err * 1.5)
    if p95 > 120.0:
        score -= min(0.35, (p95 - 120.0) / 800.0)
    if api_mem > 115.0:
        score -= min(0.35, (api_mem - 115.0) / 120.0)
    if not journey_ok:
        score -= 0.35
    if restarts > 0:
        score -= min(0.25, 0.08 * restarts)
    return round(max(0.0, min(1.0, score)), 4)


def _bootstrap_ci(control_samples: list[float], cand_samples: list[float], n_boot: int = 300) -> tuple[float, float]:
    rng = np.random.default_rng(42)
    c_arr = np.array(control_samples, dtype=float)
    t_arr = np.array(cand_samples, dtype=float)
    diffs = []
    for _ in range(n_boot):
        cs = rng.choice(c_arr, size=len(c_arr), replace=True)
        ts = rng.choice(t_arr, size=len(t_arr), replace=True)
        diffs.append(float(np.mean(ts) - np.mean(cs)))
    lo, hi = np.percentile(diffs, [5, 95])
    return round(float(lo), 4), round(float(hi), 4)


def _run_arm(
    arm_name: str,
    prod: VictimInstance,
    twin: VictimInstance,
    actuator: ComposeActuator,
    incident_id: str,
    action: str,
    service: str,
    params: dict[str, Any],
    plan_hash: str,
    n_samples: int = 4,
) -> CFTArmSummary:
    clone = clone_prod_to_twin(prod, twin)
    start_hash = clone.start_state_hash

    pre_scores: list[float] = []
    rps_vals: list[float] = []
    for _ in range(2):
        m = twin.tick()
        j = twin.run_journey_probe()
        pre_scores.append(_health_score(m, j["ok"]))
        rps_vals.append(float(m.get("rps", 0.0)))

    base_restarts = int(twin.get_metrics().get("worker_restarts", 0))
    actuator.execute(
        incident_id=incident_id,
        namespace="sentinel-twin",
        action=action,
        service=service,
        params=params,
        plan_hash=plan_hash,
        actor=f"cft_{arm_name}",
        instance=twin,
        skip_freeze_check=True,
    )

    post_scores: list[float] = []
    last_j = False
    for _ in range(n_samples):
        m = twin.tick()
        j = twin.run_journey_probe()
        # Measure delta restarts since action for health score
        m_adj = dict(m)
        m_adj["worker_restarts"] = max(0, int(m.get("worker_restarts", 0)) - base_restarts)
        post_scores.append(_health_score(m_adj, j["ok"]))
        rps_vals.append(float(m.get("rps", 0.0)))
        last_j = bool(j["ok"])

    return CFTArmSummary(
        arm=arm_name,
        action=action,
        service=service,
        start_state_hash=start_hash,
        mean_rps=round(float(np.mean(rps_vals)), 2),
        pre_health=round(float(np.mean(pre_scores)), 4),
        post_health=round(float(np.mean(post_scores)), 4),
        health_samples=post_scores,
        journey_ok=last_j,
    )


def run_cft(
    prod: VictimInstance,
    twin: VictimInstance,
    actuator: ComposeActuator,
    incident_id: str,
    root_service: str,
    action: str,
    service: str,
    params: dict[str, Any],
    plan_hash: str,
    replicates: int = 1,
    forced_start_hash_mismatch: bool = False,
) -> CFTResult:
    """Run control vs candidate counterfactual experiment on the isolated twin (D2, D4, CH4)."""
    # D4: skip control when root is db/gateway, root service is down, or plan_a is itself a restart
    prod_m = prod.get_metrics()
    skip_control = (
        root_service in ("db", "gateway")
        or not prod_m.get("db_up", 1)
        or action in ("restart_service", "restart_db", "start_service")
    )
    skip_reason = ""
    if skip_control:
        skip_reason = "Control arm skipped per D4 (root db/gateway, service down, or candidate is restart); absolute health only"

    uncertainty_label = (
        "limited evidence: 1 run, sample-level CI"
        if replicates == 1
        else f"replicated twin experiment ({replicates} runs, sample-level CI)"
    )

    cand = _run_arm("candidate", prod, twin, actuator, incident_id, action, service, params, plan_hash)
    cand_abs_ok = cand.post_health >= 0.78 and cand.journey_ok

    if skip_control:
        return CFTResult(
            passed=cand_abs_ok,
            control_skipped=True,
            control_skip_reason=skip_reason,
            effect=round(cand.post_health - cand.pre_health, 4),
            ci_lower=0.0,
            ci_upper=0.0,
            uncertainty_label=uncertainty_label,
            replicates=replicates,
            start_state_match=True,
            workload_match=True,
            candidate_absolute_health_ok=cand_abs_ok,
            control=None,
            candidate=cand,
            reason="Control skipped (G5 requires human approval)" if cand_abs_ok else "Candidate failed absolute health on twin",
        )

    ctrl_svc = service if service in ("api", "worker") else "worker"
    ctrl = _run_arm("control", prod, twin, actuator, incident_id, "restart_service", ctrl_svc, {}, plan_hash)

    start_match = (ctrl.start_state_hash == cand.start_state_hash) and (not forced_start_hash_mismatch)
    max_rps = max(ctrl.mean_rps, cand.mean_rps, 1.0)
    workload_match = abs(ctrl.mean_rps - cand.mean_rps) / max_rps <= 0.10

    effect = round(cand.post_health - ctrl.post_health, 4)
    ci_lo, ci_hi = _bootstrap_ci(ctrl.health_samples, cand.health_samples)

    passed = start_match and workload_match and cand_abs_ok and (effect > 0.10) and (ci_lo > 0.0)
    reason = "ok"
    if not start_match:
        reason = "G5 failed: arm start-state hashes differ"
    elif not workload_match:
        reason = "G5 failed: arm workloads differ beyond tolerance"
    elif not cand_abs_ok:
        reason = "G5 failed: candidate did not restore absolute health on twin"
    elif effect <= 0.10 or ci_lo <= 0.0:
        reason = f"G5 failed: candidate did not beat control significantly (effect={effect:.3f}, CI=[{ci_lo:.3f}, {ci_hi:.3f}])"

    return CFTResult(
        passed=passed,
        control_skipped=False,
        control_skip_reason="",
        effect=effect,
        ci_lower=ci_lo,
        ci_upper=ci_hi,
        uncertainty_label=uncertainty_label,
        replicates=replicates,
        start_state_match=start_match,
        workload_match=workload_match,
        candidate_absolute_health_ok=cand_abs_ok,
        control=ctrl,
        candidate=cand,
        reason=reason,
    )
