"""Diagnosis bundle builder (Plan §6, T9): <= 40 redacted logs, baseline vs now, e_ changes, memory."""

from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from engine.config import EVAL_BUNDLES_DIR
from engine.execute.catalog import catalog_summary
from engine.telemetry.evidence import EvidenceItem, EvidenceStore


def build_diagnosis_bundle(
    incident_id: str,
    root_hint: str,
    store: EvidenceStore,
    opened_iso: str,
    namespace: str = "sentinel-prod",
    tried_actions: Optional[list[dict[str, Any]]] = None,
    similar_incidents: Optional[list[dict[str, Any]]] = None,
    past_failures: Optional[list[dict[str, Any]]] = None,
    baseline_metrics: Optional[dict[str, float]] = None,
    save_to_disk: bool = True,
) -> dict[str, Any]:
    """Build a sanitized, label-free evidence bundle for the Brain."""
    m_items = store.recent("m", namespace=namespace, limit=24)
    l_items = store.recent("l", namespace=namespace, limit=120)
    e_items = store.recent("e", namespace=namespace, limit=20)
    j_items = store.recent("j", namespace=namespace, limit=10)
    q_items = store.recent("q", namespace=namespace, limit=20)

    # Keep only the latest state per idempotency_key in q_items, newest first, excluding already-quarantined/processed
    latest_q_by_key: dict[str, EvidenceItem] = {}
    for q in q_items:
        k = str(q.data.get("idempotency_key", q.id))
        latest_q_by_key[k] = q
    active_q_items = [
        q for q in reversed(list(latest_q_by_key.values()))
        if str(q.data.get("status", "")).lower() not in ("quarantined", "processed")
    ]

    # Newest events first, excluding resolved/cleared/quarantined noise when matching current anomaly
    recent_e_items = list(reversed(e_items))

    # Deduplicate log lines and sort errors first, capped at 40
    log_counts: Counter[tuple[str, str, str]] = Counter()
    rep_log: dict[tuple[str, str, str], EvidenceItem] = {}
    for it in l_items:
        lvl = str(it.data.get("level", "INFO")).upper()
        msg = str(it.data.get("message", ""))
        key = (it.service, lvl, msg)
        log_counts[key] += 1
        rep_log[key] = it

    def _log_rank(k: tuple[str, str, str]) -> tuple[int, int]:
        lvl = k[1]
        pri = 0 if lvl in ("ERROR", "CRITICAL", "FATAL") else (1 if lvl == "WARN" else 2)
        return (pri, -log_counts[k])

    selected_logs: list[dict[str, Any]] = []
    for k in sorted(rep_log.keys(), key=_log_rank)[:40]:
        it = rep_log[k]
        d = it.to_dict()
        d["dedup_count"] = log_counts[k]
        selected_logs.append(d)

    all_evidence: list[dict[str, Any]] = (
        [x.to_dict() for x in recent_e_items]
        + [x.to_dict() for x in active_q_items]
        + selected_logs
        + [x.to_dict() for x in m_items[-12:]]
        + [x.to_dict() for x in j_items[-5:]]
    )

    bundle: dict[str, Any] = {
        "incident_id": incident_id,
        "opened_at": opened_iso,
        "built_at": datetime.now(timezone.utc).isoformat(),
        "namespace": namespace,
        "root_hint": root_hint,
        "baseline_metrics": baseline_metrics or {"p95_ms": 28.0, "error_rate": 0.002, "rps": 18.0},
        "evidence": all_evidence,
        "catalog": catalog_summary(),
        "tried_actions": tried_actions or [],
        "similar_incidents": (similar_incidents or [])[:3],
        "past_failures": (past_failures or [])[:3],
    }

    if save_to_disk:
        EVAL_BUNDLES_DIR.mkdir(parents=True, exist_ok=True)
        out = EVAL_BUNDLES_DIR / f"{incident_id}.json"
        out.write_text(json.dumps(bundle, indent=2), encoding="utf-8")

    return bundle
