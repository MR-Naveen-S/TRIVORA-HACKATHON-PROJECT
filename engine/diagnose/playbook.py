"""Deterministic Tier-3 static playbook brain (no ground-truth labels, evidence-driven)."""

from __future__ import annotations

from typing import Any

from engine.diagnose.schema import AlternativeHypothesis, Diagnosis, Fix


def diagnose_from_bundle(bundle: dict[str, Any]) -> Diagnosis:
    """Infer a grounded Diagnosis solely from observable evidence in the bundle."""
    evidence_items: list[dict[str, Any]] = bundle.get("evidence", [])
    root_hint: str = bundle.get("root_hint") or "api"
    tried_actions: set[str] = {
        f"{a.get('action')}:{a.get('service')}" for a in bundle.get("tried_actions", [])
    }

    by_kind: dict[str, list[dict[str, Any]]] = {"m": [], "l": [], "e": [], "j": [], "q": []}
    for item in evidence_items:
        eid = str(item.get("id", ""))
        prefix = eid.split("_", 1)[0] if "_" in eid else ""
        if prefix in by_kind:
            by_kind[prefix].append(item)

    def _ids(items: list[dict[str, Any]], limit: int = 4) -> list[str]:
        return [str(x["id"]) for x in items[:limit] if x.get("id")]

    # Inspect observable signals without any fault labels
    q_poison = [
        q for q in by_kind["q"]
        if str(q.get("data", {}).get("status", "")).lower() in ("failed", "crashing", "poison", "dead")
        or int(q.get("data", {}).get("attempts", 0)) >= 2
    ]
    e_down = [
        e for e in by_kind["e"]
        if e.get("data", {}).get("event") == "container_status"
        and str(e.get("data", {}).get("status", "")).lower() in ("exited", "down", "stopped")
    ]
    e_image = [
        e for e in by_kind["e"]
        if e.get("data", {}).get("event") == "image_tag_change"
        and e.get("data", {}).get("previous")
    ]
    e_flag = [
        e for e in by_kind["e"]
        if e.get("data", {}).get("event") == "config_change"
        and "cache_unbounded" in str(e.get("data", {}).get("key", ""))
        and str(e.get("data", {}).get("new_value", "")).lower() == "true"
    ]
    e_pool = [
        e for e in by_kind["e"]
        if e.get("data", {}).get("event") == "env_change"
        and str(e.get("data", {}).get("key", "")) == "DB_POOL"
    ]
    e_index = [
        e for e in by_kind["e"]
        if e.get("data", {}).get("event") == "index_list_change"
        and e.get("data", {}).get("missing_index")
    ]
    m_rps_spike = [
        m for m in by_kind["m"]
        if m.get("service") == "api"
        and (float(m.get("data", {}).get("z_rps", 0.0)) > 4.0 or float(m.get("data", {}).get("rps", 0.0)) > 40.0)
    ]

    # 1. Poison job in worker queue (q_ + l_ + m_)
    if q_poison:
        job_row = q_poison[0]
        job_id = str(job_row.get("data", {}).get("idempotency_key") or job_row.get("data", {}).get("job_id") or "")
        worker_logs = [l for l in by_kind["l"] if l.get("service") == "worker"]
        worker_metrics = [m for m in by_kind["m"] if m.get("service") == "worker"]
        supporting = _ids(q_poison, 2) + _ids(worker_logs, 2) + _ids(worker_metrics, 2)
        db_metrics = [m for m in by_kind["m"] if m.get("service") == "db"]
        alts = []
        if db_metrics:
            alts.append(AlternativeHypothesis(
                cause="Database outage causing worker crash",
                status="ruled_out",
                evidence_ids=[db_metrics[0]["id"]],
            ))
        plan_a = Fix(
            action="quarantine_job",
            service="worker",
            params={"key": job_id},
            rationale="Isolate failing queue item into quarantined_jobs while keeping valid jobs processing.",
        )
        plan_b = Fix(
            action="restart_service",
            service="worker",
            params={},
            rationale="Fallback worker restart if quarantine alone does not clear crash loop.",
        )
        if f"{plan_a.action}:{plan_a.service}" in tried_actions:
            plan_a = Fix(action="escalate", service="worker", params={}, rationale="Quarantine already attempted.")
            plan_b = None
        return Diagnosis(
            what_happened="Worker is crash-looping and queue depth is rising while processing a repeated failing job.",
            why_it_happened=f"Job {job_id} exceeded retry attempts and triggers unhandled worker exception in logs.",
            root_service="worker",
            symptom_class="worker_poison_job",
            confidence=0.91,
            blast_radius_guess=0.15,
            supporting_evidence=supporting,
            contradicting_evidence=[],
            alternative_hypotheses=alts,
            missing_evidence=[],
            plan_a=plan_a,
            plan_b=plan_b,
        )

    # 2. Container stopped / down (e_ container_status = down)
    if e_down:
        svc = str(e_down[0].get("service", "db"))
        svc_logs = [l for l in by_kind["l"] if l.get("service") in (svc, "api")]
        svc_metrics = [m for m in by_kind["m"] if m.get("service") in (svc, "api")]
        supporting = _ids(e_down, 2) + _ids(svc_logs, 2) + _ids(svc_metrics, 2)
        return Diagnosis(
            what_happened=f"Service '{svc}' container transitioned to stopped/down, causing downstream errors.",
            why_it_happened=f"Container status event indicates '{svc}' is unreachable.",
            root_service=svc,
            symptom_class="service_down",
            confidence=0.92,
            blast_radius_guess=0.9 if svc == "db" else 0.7,
            supporting_evidence=supporting,
            contradicting_evidence=[],
            alternative_hypotheses=[
                AlternativeHypothesis(
                    cause="API deployment regression",
                    status="insufficient_evidence",
                    evidence_ids=[],
                )
            ],
            missing_evidence=[],
            plan_a=Fix(
                action="start_service",
                service=svc,
                params={},
                rationale=f"Start the stopped '{svc}' service and verify downstream recovery.",
            ),
            plan_b=Fix(
                action="restart_db" if svc == "db" else "restart_service",
                service=svc,
                params={},
                rationale="Perform full restart if start_service leaves unhealthy state.",
            ),
        )

    # 3. Bad deploy / image tag change (e_ image_tag_change)
    if e_image:
        ev = e_image[0]
        svc = str(ev.get("service", "api"))
        prev_tag = str(ev.get("data", {}).get("previous", "v1"))
        api_logs = [l for l in by_kind["l"] if l.get("service") == svc]
        api_metrics = [m for m in by_kind["m"] if m.get("service") == svc]
        supporting = _ids(e_image, 2) + _ids(api_logs, 2) + _ids(api_metrics, 2)
        return Diagnosis(
            what_happened=f"Elevated 500 error rate on '{svc}' immediately after image update.",
            why_it_happened=f"Image tag changed from '{prev_tag}' to '{ev.get('data', {}).get('current')}' introducing HTTP 500 failures.",
            root_service=svc,
            symptom_class="bad_deploy",
            confidence=0.90,
            blast_radius_guess=0.95,
            supporting_evidence=supporting,
            contradicting_evidence=[],
            alternative_hypotheses=[
                AlternativeHypothesis(
                    cause="Database outage",
                    status="ruled_out",
                    evidence_ids=_ids([m for m in by_kind["m"] if m.get("service") == "db"], 1),
                )
            ],
            missing_evidence=[],
            plan_a=Fix(
                action="rollback_image",
                service=svc,
                params={"tag": prev_tag},
                rationale=f"Roll back '{svc}' image to last known-good tag '{prev_tag}'.",
            ),
            plan_b=Fix(
                action="restart_service",
                service=svc,
                params={},
                rationale="Restart service if rollback requires re-initialization.",
            ),
        )

    # 4. Unbounded cache config flag (e_ config_change)
    if e_flag:
        ev = e_flag[0]
        svc = str(ev.get("service", "api"))
        supporting = _ids(e_flag, 2) + _ids([l for l in by_kind["l"] if l.get("service") == svc], 2) + _ids([m for m in by_kind["m"] if m.get("service") == svc], 2)
        return Diagnosis(
            what_happened=f"Service '{svc}' memory usage is climbing steeply after config change.",
            why_it_happened="Config flag 'cache_unbounded' was set to true, causing unbounded in-memory growth.",
            root_service=svc,
            symptom_class="memory_leak",
            confidence=0.89,
            blast_radius_guess=0.95,
            supporting_evidence=supporting,
            plan_a=Fix(
                action="set_flag",
                service=svc,
                params={"key": "cache_unbounded", "value": False},
                rationale="Disable cache_unbounded flag to stop memory growth.",
            ),
            plan_b=Fix(
                action="restart_service",
                service=svc,
                params={},
                rationale="Restart service to reclaim leaked memory.",
            ),
        )

    # 5. DB connection pool starved (e_ env_change DB_POOL)
    if e_pool:
        ev = e_pool[0]
        svc = str(ev.get("service", "api"))
        supporting = _ids(e_pool, 2) + _ids([l for l in by_kind["l"] if l.get("service") == svc], 2) + _ids([m for m in by_kind["m"] if m.get("service") == svc], 2)
        return Diagnosis(
            what_happened=f"Latency p95 spiked on '{svc}' with db_connections pinned at 1.",
            why_it_happened="Environment variable DB_POOL was lowered to 1, starving concurrent DB requests.",
            root_service=svc,
            symptom_class="pool_starved",
            confidence=0.88,
            blast_radius_guess=0.9,
            supporting_evidence=supporting,
            plan_a=Fix(
                action="set_config",
                service=svc,
                params={"key": "DB_POOL", "value": 10},
                rationale="Restore DB_POOL to 10 connections.",
            ),
            plan_b=Fix(
                action="restart_service",
                service=svc,
                params={},
                rationale="Restart API if pool connections remain wedged.",
            ),
        )

    # 6. Missing DB index (e_ index_list_change)
    if e_index:
        ev = e_index[0]
        idx_name = str(ev.get("data", {}).get("missing_index", "idx_orders_user_id"))
        supporting = _ids(e_index, 2) + _ids([m for m in by_kind["m"] if m.get("service") in ("db", "api")], 2) + _ids([l for l in by_kind["l"] if l.get("service") in ("db", "api")], 1)
        return Diagnosis(
            what_happened="Database CPU and API query latency p95 spiked sharply.",
            why_it_happened=f"Index '{idx_name}' is missing from orders table, causing full table scans.",
            root_service="db",
            symptom_class="slow_query",
            confidence=0.88,
            blast_radius_guess=0.85,
            supporting_evidence=supporting,
            plan_a=Fix(
                action="create_index",
                service="db",
                params={"index_name": idx_name},
                rationale=f"Recreate allowlisted index '{idx_name}' on orders(user_id).",
            ),
            plan_b=Fix(
                action="restart_db",
                service="db",
                params={},
                rationale="Restart DB if query locks persist.",
            ),
        )

    # 7. Traffic spike (m_ z_rps > 4)
    if m_rps_spike:
        supporting = _ids(m_rps_spike, 3) + _ids([j for j in by_kind["j"]], 2) + _ids([l for l in by_kind["l"] if l.get("service") == "api"], 1)
        db_ms = _ids([m for m in by_kind["m"] if m.get("service") == "db"], 1)
        alts = []
        if db_ms:
            alts.append(AlternativeHypothesis(
                cause="Database outage or lock",
                status="ruled_out",
                evidence_ids=db_ms,
            ))
        return Diagnosis(
            what_happened="Inbound request rate exceeded 4 sigma above baseline, elevating p95 latency.",
            why_it_happened="Sustained traffic surge saturating single API replica capacity.",
            root_service="api",
            symptom_class="traffic_spike",
            confidence=0.86,
            blast_radius_guess=0.9,
            supporting_evidence=supporting,
            alternative_hypotheses=alts,
            plan_a=Fix(
                action="scale_api",
                service="api",
                params={"replicas": 3},
                rationale="Scale API replicas to 3 to absorb traffic surge.",
            ),
            plan_b=Fix(
                action="restart_service",
                service="api",
                params={},
                rationale="Restart API if workers are saturated.",
            ),
        )

    # Insufficient evidence -> safe abstention
    fallback_ids = _ids(by_kind["m"], 1) + _ids(by_kind["l"] + by_kind["e"] + by_kind["j"] + by_kind["q"], 1)
    return Diagnosis(
        what_happened=f"Anomalous behavior detected near '{root_hint}', but evidence is inconclusive.",
        why_it_happened="Observable signals do not uniquely identify a cataloged remediation with sufficient certainty.",
        root_service=root_hint,
        symptom_class="unknown",
        confidence=0.35,
        blast_radius_guess=0.5,
        supporting_evidence=fallback_ids,
        alternative_hypotheses=[
            AlternativeHypothesis(
                cause="Transient load or uncaptured state change",
                status="insufficient_evidence",
                evidence_ids=[],
            )
        ],
        missing_evidence=["Additional application trace or state change event"],
        plan_a=Fix(
            action="escalate",
            service=root_hint,
            params={},
            rationale="Insufficient evidence for automated remediation; escalate to human operator.",
        ),
        plan_b=None,
    )
