"""Statistical anomaly spotter: EWMA + z-score with floor, 3-of-5 rule, frozen baseline, memory slope."""

from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass, field
import time
from typing import Any, Optional

import numpy as np


@dataclass
class Alert:
    id: str
    ts: str
    service: str
    metric: str
    value: float
    baseline_mean: float
    z_score: float
    severity: str       # critical | warning
    reason: str
    evidence_ids: list[str] = field(default_factory=list)
    is_hard_rule: bool = False


@dataclass
class PredictiveWarning:
    service: str
    metric: str
    window_samples: int
    slope_per_sample: float
    horizon_s: float
    r_squared: float
    evidence_ids: list[str]
    message: str


@dataclass
class _EWMAState:
    mean: float = 0.0
    var: float = 1.0
    count: int = 0
    frozen: bool = False
    history: deque[float] = field(default_factory=lambda: deque(maxlen=30))
    breaches: deque[bool] = field(default_factory=lambda: deque(maxlen=5))


METRIC_FLOORS: dict[str, tuple[float, float]] = {
    # (min_std_floor, hard_min_delta_above_baseline)
    "p95_ms": (12.0, 60.0),
    "error_rate": (0.015, 0.05),
    "rps": (4.0, 20.0),
    "cpu_pct": (6.0, 25.0),
    "mem_mb": (8.0, 25.0),
    "queue_depth": (2.0, 4.0),
}


class AnomalySpotter:
    """Detects anomalies with 60s/configured warmup, frozen baseline, 3-of-5 rule, and hard rules."""

    def __init__(self, warmup_s: float = 8.0, alpha: float = 0.2) -> None:
        self.warmup_s = warmup_s
        self.alpha = alpha
        self.started_at = time.time()
        self._states: dict[tuple[str, str], _EWMAState] = defaultdict(_EWMAState)
        self._prev_restarts: dict[str, int] = {}
        self._seen_sample_keys: set[str] = set()
        self._seq = 0
        self.warnings: list[PredictiveWarning] = []

    def is_warmed_up(self, elapsed_s: Optional[float] = None) -> bool:
        el = elapsed_s if elapsed_s is not None else (time.time() - self.started_at)
        return el >= self.warmup_s

    def freeze_baselines(self) -> None:
        for st in self._states.values():
            if st.count >= 3:
                st.frozen = True

    def observe(
        self,
        metrics: dict[str, Any],
        evidence_by_service: dict[str, list[str]] | None = None,
        elapsed_s: Optional[float] = None,
    ) -> list[Alert]:
        ts = str(metrics.get("ts", ""))
        ns = str(metrics.get("namespace", "sentinel-prod"))
        # Deduplicate identical telemetry samples fed twice (CH9)
        sample_key = f"{ns}:{ts}:{metrics.get('rps')}:{metrics.get('p95_ms')}:{metrics.get('error_rate')}:{metrics.get('queue_depth')}:{metrics.get('db_up')}:{metrics.get('worker_restarts')}"
        if ts and sample_key in self._seen_sample_keys:
            return []
        if ts:
            self._seen_sample_keys.add(sample_key)
            if len(self._seen_sample_keys) > 2000:
                self._seen_sample_keys.clear()

        warmed = self.is_warmed_up(elapsed_s)
        if warmed:
            self.freeze_baselines()

        alerts: list[Alert] = []
        ev_map = evidence_by_service or {}
        containers = metrics.get("containers", [])
        self.warnings = []

        # Aggregate per-service metrics
        svc_seen: set[str] = set()
        for c in containers:
            svc = str(c["service"])
            if svc in svc_seen:
                continue
            svc_seen.add(svc)
            svc_eids = ev_map.get(svc, [])

            # Hard rule 1: container down / exited
            if str(c.get("status", "running")).lower() in ("exited", "down", "stopped"):
                self._seq += 1
                alerts.append(Alert(
                    id=f"al_{self._seq}",
                    ts=ts,
                    service=svc,
                    metric="container_status",
                    value=0.0,
                    baseline_mean=1.0,
                    z_score=10.0,
                    severity="critical",
                    reason=f"Hard rule: {svc} container status is {c.get('status')}",
                    evidence_ids=svc_eids[:4],
                    is_hard_rule=True,
                ))

            # Hard rule 2: worker restarts delta or status == restarting
            restarts = int(c.get("restarts", 0))
            prev_r = self._prev_restarts.get(c["id"], restarts)
            self._prev_restarts[c["id"]] = restarts
            if c.get("status") == "restarting" or (warmed and restarts > prev_r):
                self._seq += 1
                alerts.append(Alert(
                    id=f"al_{self._seq}",
                    ts=ts,
                    service=svc,
                    metric="restarts",
                    value=float(restarts),
                    baseline_mean=float(prev_r),
                    z_score=8.0,
                    severity="critical",
                    reason=f"Hard rule: {svc} restart detected (restarts={restarts})",
                    evidence_ids=svc_eids[:4],
                    is_hard_rule=True,
                ))

            # Hard rule 3: elevated error rate
            err = float(c.get("error_rate", 0.0))
            if warmed and err >= 0.12:
                self._seq += 1
                alerts.append(Alert(
                    id=f"al_{self._seq}",
                    ts=ts,
                    service=svc,
                    metric="error_rate",
                    value=err,
                    baseline_mean=0.002,
                    z_score=round((err - 0.002) / 0.015, 2),
                    severity="critical",
                    reason=f"Hard rule: {svc} error_rate={err:.2%}",
                    evidence_ids=svc_eids[:4],
                    is_hard_rule=True,
                ))

            # Statistical EWMA + z > 4 + 3-of-5 rule
            for metric_name in ("p95_ms", "rps", "cpu_pct", "mem_mb"):
                val = float(c.get(metric_name, 0.0))
                st = self._states[(svc, metric_name)]
                st.history.append(val)
                floor_std, min_delta = METRIC_FLOORS.get(metric_name, (1.0, 5.0))

                if not st.frozen:
                    if st.count == 0:
                        st.mean = val
                        st.var = floor_std ** 2
                    else:
                        diff = val - st.mean
                        st.mean = (1 - self.alpha) * st.mean + self.alpha * val
                        st.var = (1 - self.alpha) * st.var + self.alpha * (diff ** 2)
                    st.count += 1
                    continue

                std = max(floor_std, float(np.sqrt(max(st.var, 1e-6))))
                z = (val - st.mean) / std
                breach = (z > 4.0) and ((val - st.mean) >= min_delta)
                st.breaches.append(breach)
                if sum(st.breaches) >= 3:
                    self._seq += 1
                    alerts.append(Alert(
                        id=f"al_{self._seq}",
                        ts=ts,
                        service=svc,
                        metric=metric_name,
                        value=round(val, 2),
                        baseline_mean=round(st.mean, 2),
                        z_score=round(z, 2),
                        severity="critical" if z > 6.0 else "warning",
                        reason=f"EWMA 3-of-5 breach on {svc}.{metric_name}: {val:.1f} vs baseline {st.mean:.1f} (z={z:.1f})",
                        evidence_ids=svc_eids[:4],
                    ))

                # Predictive memory slope warning (never triggers disruptive action directly)
                if metric_name == "mem_mb" and len(st.history) >= 6:
                    arr = np.array(list(st.history)[-8:], dtype=float)
                    x = np.arange(len(arr), dtype=float)
                    slope, intercept = np.polyfit(x, arr, 1)
                    if slope > 2.5:
                        ss_tot = float(np.sum((arr - np.mean(arr)) ** 2)) or 1.0
                        ss_res = float(np.sum((arr - (slope * x + intercept)) ** 2))
                        r2 = max(0.0, 1.0 - (ss_res / ss_tot))
                        if r2 > 0.75:
                            limit = float(c.get("mem_limit_mb", 256.0))
                            rem_samples = max(1.0, (limit - arr[-1]) / slope)
                            self.warnings.append(PredictiveWarning(
                                service=svc,
                                metric="mem_mb",
                                window_samples=len(arr),
                                slope_per_sample=round(float(slope), 2),
                                horizon_s=round(rem_samples * 2.0, 1),
                                r_squared=round(r2, 3),
                                evidence_ids=svc_eids[:2],
                                message=f"Predictive warning: {svc} memory growing +{slope:.1f} MB/sample (OOM in ~{rem_samples*2:.0f}s, R²={r2:.2f})",
                            ))
                            if arr[-1] > limit * 0.52 and sum(st.breaches) < 3:
                                self._seq += 1
                                alerts.append(Alert(
                                    id=f"al_{self._seq}",
                                    ts=ts,
                                    service=svc,
                                    metric="mem_slope",
                                    value=round(arr[-1], 2),
                                    baseline_mean=round(st.mean, 2),
                                    z_score=5.0,
                                    severity="warning",
                                    reason=f"Memory slope sustained +{slope:.1f} MB/sample on {svc}",
                                    evidence_ids=svc_eids[:4],
                                ))

        # Check queue depth
        qd = float(metrics.get("queue_depth", 0))
        q_st = self._states[("worker", "queue_depth")]
        if not q_st.frozen:
            q_st.mean = qd if q_st.count == 0 else (0.8 * q_st.mean + 0.2 * qd)
            q_st.count += 1
        elif qd - q_st.mean >= 4.0:
            q_st.breaches.append(True)
            if sum(q_st.breaches) >= 3:
                self._seq += 1
                alerts.append(Alert(
                    id=f"al_{self._seq}",
                    ts=ts,
                    service="worker",
                    metric="queue_depth",
                    value=qd,
                    baseline_mean=round(q_st.mean, 2),
                    z_score=5.5,
                    severity="critical",
                    reason=f"Queue depth rising ({int(qd)} pending)",
                    evidence_ids=ev_map.get("worker", [])[:4],
                ))
        else:
            q_st.breaches.append(False)

        return alerts
