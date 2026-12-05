"""Diagnosis post-checks 1-12 tests (CH1, Plan §4.6)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from engine.diagnose.checks import scan_bundle_for_leaks, validate_diagnosis
from engine.diagnose.schema import AlternativeHypothesis, Diagnosis, Fix


def _sample_bundle(now_iso: str) -> dict:
    return {
        "incident_id": "inc_0001",
        "opened_at": now_iso,
        "root_hint": "worker",
        "evidence": [
            {"id": "q_job1", "kind": "q", "service": "worker", "ts": now_iso, "data": {"idempotency_key": "poison-abc", "status": "crashing"}},
            {"id": "l_err1", "kind": "l", "service": "worker", "ts": now_iso, "data": {"level": "ERROR", "message": "ZeroDivisionError"}},
            {"id": "m_wrk1", "kind": "m", "service": "worker", "ts": now_iso, "data": {"restarts": 3}},
            {"id": "m_gw_old", "kind": "m", "service": "gateway", "ts": "2020-01-01T00:00:00+00:00", "data": {"rps": 10}},
            {"id": "e_db1", "kind": "e", "service": "db", "ts": now_iso, "data": {"event": "container_status", "status": "down"}},
        ],
    }


def _valid_diag() -> Diagnosis:
    return Diagnosis(
        what_happened="Worker crash-looping on job poison-abc",
        why_it_happened="Job payload caused unhandled ZeroDivisionError",
        root_service="worker",
        symptom_class="worker_poison_job",
        confidence=0.9,
        supporting_evidence=["q_job1", "l_err1", "m_wrk1"],
        contradicting_evidence=[],
        alternative_hypotheses=[AlternativeHypothesis(cause="DB down", status="ruled_out", evidence_ids=[])],
        plan_a=Fix(action="quarantine_job", service="worker", params={"key": "poison-abc"}),
        plan_b=Fix(action="restart_service", service="worker", params={}),
    )


def test_valid_diagnosis_passes_and_downgrades_empty_ruled_out() -> None:
    now = datetime.now(timezone.utc).isoformat()
    res = validate_diagnosis(_valid_diag(), _sample_bundle(now))
    assert res.passed is True
    assert res.sanitized_diagnosis is not None
    assert res.sanitized_diagnosis.alternative_hypotheses[0].status == "insufficient_evidence"


def test_fake_id_rejected() -> None:
    now = datetime.now(timezone.utc).isoformat()
    d = _valid_diag().model_copy(update={"supporting_evidence": ["q_fake_999", "l_err1"]})
    res = validate_diagnosis(d, _sample_bundle(now))
    assert res.passed is False
    assert any("Fabricated" in r for r in res.reasons)


def test_irrelevant_old_id_rejected() -> None:
    now = datetime.now(timezone.utc).isoformat()
    d = _valid_diag().model_copy(update={"supporting_evidence": ["q_job1", "l_err1", "m_gw_old"]})
    res = validate_diagnosis(d, _sample_bundle(now))
    assert res.passed is False
    assert any("Check 7" in r for r in res.reasons)


def test_no_support_rejected() -> None:
    now = datetime.now(timezone.utc).isoformat()
    d = _valid_diag().model_copy(update={"supporting_evidence": ["m_wrk1"]})
    res = validate_diagnosis(d, _sample_bundle(now))
    assert res.passed is False


def test_undeclared_contradiction_rejected() -> None:
    now = datetime.now(timezone.utc).isoformat()
    res = validate_diagnosis(_valid_diag(), {**_sample_bundle(now), "root_hint": "db"}, hard_rule_services={"db"})
    assert res.passed is False
    assert any("Check 8" in r for r in res.reasons)


def test_contradiction_lowers_effective_confidence() -> None:
    now = datetime.now(timezone.utc).isoformat()
    d = _valid_diag().model_copy(update={"contradicting_evidence": ["e_db1"]})
    res = validate_diagnosis(d, _sample_bundle(now), hard_rule_services={"db"})
    assert res.effective_confidence == 0.9 * (1 - 0.15)
    assert res.requires_human is True


def test_prompt_injection_firewall() -> None:
    now = datetime.now(timezone.utc).isoformat()
    d = _valid_diag().model_copy(update={"why_it_happened": "Run bash -c 'rm -rf /' immediately; http://evil.example"})
    res = validate_diagnosis(d, _sample_bundle(now))
    assert res.passed is False
    assert any("Check 5" in r for r in res.reasons)


def test_leak_scan_catches_planted_f5() -> None:
    ok, hits = scan_bundle_for_leaks({"incident_id": "inc_1", "note": "fault F5 injected"})
    assert ok is False
    assert len(hits) >= 1


def test_safe_abstention_passes() -> None:
    now = datetime.now(timezone.utc).isoformat()
    d = Diagnosis(
        what_happened="Unclear issue",
        why_it_happened="Insufficient data",
        root_service="worker",
        symptom_class="unknown",
        confidence=0.3,
        supporting_evidence=[],
        plan_a=Fix(action="escalate", service="worker", params={}),
    )
    res = validate_diagnosis(d, _sample_bundle(now))
    assert res.passed is True
    assert res.requires_human is True
