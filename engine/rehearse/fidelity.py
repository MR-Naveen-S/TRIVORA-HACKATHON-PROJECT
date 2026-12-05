"""Twin Fidelity Index (TFI) and per-metric fidelity checks (T13, D3, CH4)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np


@dataclass
class TFIResult:
    tfi: float
    signature_jaccard: float
    shape_similarity: float
    class_match: float
    coverage: float
    per_metric_fidelity: dict[str, float]
    missing_signals: list[str]
    required_metric: str
    required_metric_ok: bool
    reason: str
    band: str   # escalate (<0.55) | human_only (0.55-0.69) | low_auto (0.70-0.79) | medium_auto (>=0.80)


FAULT_REQUIRED_METRIC: dict[str, str] = {
    "memory_leak": "api_mem_mb",
    "bad_deploy": "error_rate",
    "pool_starved": "p95_ms",
    "slow_query": "p95_ms",
    "worker_poison_job": "worker_restarts",
    "traffic_spike": "p95_ms",
    "service_down": "db_up",
}


def compute_tfi(
    prod_series: dict[str, list[float]],
    twin_series: dict[str, list[float]],
    prod_signature: set[str],
    twin_signature: set[str],
    symptom_class: str,
    prod_class: str = "",
    twin_class: str = "",
) -> TFIResult:
    """Compute TFI = 0.45*Jaccard + 0.35*shape + 0.20*class_match with CH4 checks."""
    union = prod_signature | twin_signature
    sig_jaccard = (len(prod_signature & twin_signature) / len(union)) if union else 0.0

    required_metric = FAULT_REQUIRED_METRIC.get(symptom_class, "p95_ms")
    expected_metrics = list(prod_series.keys())
    per_metric: dict[str, float] = {}
    missing: list[str] = []

    for m in expected_metrics:
        p_vals = prod_series.get(m, [])
        t_vals = twin_series.get(m, [])
        if not p_vals or not t_vals:
            missing.append(m)
            continue
        p_arr = np.array(p_vals, dtype=float)
        t_arr = np.array(t_vals, dtype=float)
        p_mean = float(np.mean(p_arr))
        t_mean = float(np.mean(t_arr))
        denom = max(abs(p_mean), abs(t_mean), 1.0)
        rel_err = min(1.0, abs(p_mean - t_mean) / denom)
        # Direction check for trending/binary metrics
        same_dir = True
        if len(p_arr) >= 2 and len(t_arr) >= 2:
            p_delta = p_arr[-1] - p_arr[0]
            t_delta = t_arr[-1] - t_arr[0]
            if (p_delta > 5 and t_delta < -5) or (p_delta < -5 and t_delta > 5):
                same_dir = False
        sim = (1.0 - rel_err) if same_dir else 0.0
        per_metric[m] = round(max(0.0, min(1.0, sim)), 3)

    coverage = round(len(per_metric) / max(1, len(expected_metrics)), 3)
    shape_sim = round(float(np.mean(list(per_metric.values()))) if per_metric else 0.0, 3)

    if prod_class and twin_class:
        cls_match = 1.0 if prod_class == twin_class else 0.0
    else:
        cls_match = 1.0 if per_metric.get(required_metric, 0.0) >= 0.55 else 0.0

    tfi = round(0.45 * sig_jaccard + 0.35 * shape_sim + 0.20 * cls_match, 3)

    req_score = per_metric.get(required_metric, 0.0)
    req_ok = (required_metric not in missing) and (req_score >= 0.50)

    if not req_ok:
        reason = f"Required metric '{required_metric}' not reproduced on twin (score={req_score:.2f}, missing={required_metric in missing})"
        band = "human_only" if tfi >= 0.55 else "escalate"
    elif tfi < 0.55:
        reason = f"TFI {tfi:.2f} < 0.55; twin does not reproduce incident"
        band = "escalate"
    elif tfi < 0.70:
        reason = f"TFI {tfi:.2f} in [0.55, 0.69]; human approval required"
        band = "human_only"
    elif tfi < 0.80:
        reason = f"TFI {tfi:.2f} >= 0.70; low-risk auto eligible"
        band = "low_auto"
    else:
        reason = f"TFI {tfi:.2f} >= 0.80; medium/low-risk auto eligible"
        band = "medium_auto"

    return TFIResult(
        tfi=tfi,
        signature_jaccard=round(sig_jaccard, 3),
        shape_similarity=shape_sim,
        class_match=cls_match,
        coverage=coverage,
        per_metric_fidelity=per_metric,
        missing_signals=missing,
        required_metric=required_metric,
        required_metric_ok=req_ok,
        reason=reason,
        band=band,
    )
