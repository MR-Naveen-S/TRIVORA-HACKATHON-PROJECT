"""Signed command security (CH8), Cloud limits (CH13), Outbox, Ledger, and Twin Isolation tests."""

from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from cloud.app import app as cloud_app, reset_cloud_state
from engine.cloudlink.outbox import EdgeOutbox
from engine.config import get_config
from engine.govern.approval import CommandVerifier, build_signed_command
from engine.memory.ledger import ProofLedger
from engine.rehearse.cloner import TwinIsolationError, assert_twin_isolated
from victim.local_stack import VictimInstance


def test_ch8_command_verifier_rules() -> None:
    v = CommandVerifier("secret-key", local_pin="2026")
    v.register_pending("inc_1", "sha256:abc", "quarantine_job", "worker", {"key": "k1"}, ttl_s=120.0, now_ts=1000.0)

    # Bad signature rejected
    bad_sig = build_signed_command(1, "approve", {}, "inc_1", "sha256:abc", "wrong-secret")
    assert v.verify_command(bad_sig, pin="2026", now_ts=1010.0)[0] is False

    # Plan hash mismatch rejected
    wrong_hash = build_signed_command(1, "approve", {}, "inc_1", "sha256:changed", "secret-key")
    ok, code, msg = v.verify_command(wrong_hash, pin="2026", now_ts=1010.0)
    assert ok is False and code == 409 and "plan changed" in msg

    # Valid approval succeeds
    good = build_signed_command(2, "approve", {}, "inc_1", "sha256:abc", "secret-key")
    assert v.verify_command(good, pin="2026", now_ts=1010.0)[0] is True

    # Duplicate command id rejected (409)
    assert v.verify_command(good, pin="2026", now_ts=1011.0)[1] == 409

    # Stale seq rejected
    stale = build_signed_command(1, "stop", {}, "inc_1", "", "secret-key")
    assert v.verify_command(stale, pin="2026", now_ts=1011.0)[1] == 409

    # Stop always wins over pending approval
    v.register_pending("inc_2", "sha256:xyz", "rollback_image", "api", {"tag": "v1"}, ttl_s=120.0, now_ts=1010.0)
    stop_cmd = build_signed_command(3, "stop", {}, "inc_2", "", "secret-key")
    assert v.verify_command(stop_cmd, pin="2026", now_ts=1012.0)[0] is True

    # Expired approval rejected
    v.register_pending("inc_3", "sha256:qqq", "start_service", "db", {}, ttl_s=10.0, now_ts=1000.0)
    exp_cmd = build_signed_command(4, "approve", {}, "inc_3", "sha256:qqq", "secret-key")
    assert v.verify_command(exp_cmd, pin="2026", now_ts=1050.0)[1] == 410


def test_outbox_overflow_keeps_critical_events() -> None:
    ob = EdgeOutbox(max_size=5)
    ob.enqueue("inc_1", "transition", "DETECTED", {"a": 1})
    for i in range(6):
        ob.enqueue("SYSTEM", "metric", "WATCHING", {"i": i})
    batch = ob.peek_batch(10)
    kinds = [b["kind"] for b in batch]
    assert "transition" in kinds
    assert ob.dropped_metric_count >= 1


def test_cloud_dedup_ordering_and_413() -> None:
    reset_cloud_state()
    cfg = get_config()
    client = TestClient(cloud_app)
    hdr = {"Authorization": f"Bearer {cfg.cloud_token}"}

    # Out-of-order + duplicate events stored once and ordered by seq
    r = client.post("/api/events", json={"events": [
        {"seq": 2, "ts": "2026-12-05T10:00:02Z", "incident_id": "inc_1", "kind": "transition", "state": "TRIAGED", "data": {}, "idempotency_key": "k2"},
        {"seq": 1, "ts": "2026-12-05T10:00:01Z", "incident_id": "inc_1", "kind": "transition", "state": "DETECTED", "data": {}, "idempotency_key": "k1"},
        {"seq": 2, "ts": "2026-12-05T10:00:02Z", "incident_id": "inc_1", "kind": "transition", "state": "TRIAGED", "data": {}, "idempotency_key": "k2"},
    ]}, headers=hdr)
    assert r.status_code == 200
    assert r.json()["accepted"] == 2

    # Oversize > 64KB -> 413
    big = "x" * 70000
    r_big = client.post("/api/events", json={"events": [{"seq": 3, "idempotency_key": "k3", "data": {"blob": big}}]}, headers=hdr)
    assert r_big.status_code == 413


def test_ledger_tamper_fails_verification() -> None:
    ledger = ProofLedger()
    ledger.append("inc_1", {"action": "quarantine_job", "tfi": 0.91})
    ledger.append("inc_2", {"action": "rollback_image", "tfi": 0.88})
    assert ledger.verify_chain()[0] is True
    # Tamper entry 1
    ledger.entries[0].bundle["action"] = "tampered"
    ok, msg = ledger.verify_chain()
    assert ok is False and "Tamper" in msg


def test_twin_isolation_aborts_on_shared_dir(tmp_path: Path) -> None:
    shared = tmp_path / "shared"
    p = VictimInstance("sentinel-prod", shared)
    t = VictimInstance("sentinel-twin", shared)
    try:
        assert_twin_isolated(p, t)
        assert False, "Expected TwinIsolationError"
    except TwinIsolationError:
        pass
