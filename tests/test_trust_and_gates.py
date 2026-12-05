"""Trust math (CH3) and policy gates (G1..G7, CH2) tests."""

from __future__ import annotations

from engine.govern.trust import CI_LOWER_GATE, POSTERIOR_MEAN_GATE, TrustStore


def test_worked_example_4_asks_5_autos() -> None:
    """Plan §4.7 worked example: 4 successes -> lower bound 0.549 -> ask; 5 -> 0.607, mean 0.857 -> auto."""
    ts = TrustStore()
    for i in range(4):
        ts.record_outcome(
            run_id=f"run_{i}",
            signature_hash="sig_f5",
            signature_tokens=["worker", "restarts"],
            action="quarantine_job",
            service="worker",
            fingerprint="fp_v1",
            verify_pass=True,
            durable=True,
        )
    s4 = ts.evaluate("sig_f5", ["worker", "restarts"], "quarantine_job", "worker", "fp_v1")
    assert round(s4.ci_lower_5pct, 3) == 0.549
    assert s4.ci_lower_5pct < CI_LOWER_GATE["low"]  # type: ignore[operator]

    ts.record_outcome(
        run_id="run_4",
        signature_hash="sig_f5",
        signature_tokens=["worker", "restarts"],
        action="quarantine_job",
        service="worker",
        fingerprint="fp_v1",
        verify_pass=True,
        durable=True,
    )
    s5 = ts.evaluate("sig_f5", ["worker", "restarts"], "quarantine_job", "worker", "fp_v1")
    assert round(s5.ci_lower_5pct, 3) == 0.607
    assert round(s5.posterior_mean, 3) == 0.857
    assert s5.ci_lower_5pct >= CI_LOWER_GATE["low"]  # type: ignore[operator]
    assert s5.posterior_mean >= POSTERIOR_MEAN_GATE["low"]  # type: ignore[operator]


def test_ch3_dedup_fixture_fingerprint_and_durable_penalty() -> None:
    ts = TrustStore()
    assert ts.record_outcome("dup1", "sig", ["a"], "quarantine_job", "worker", "fp1", True, True) is True
    assert ts.record_outcome("dup1", "sig", ["a"], "quarantine_job", "worker", "fp1", True, True) is False
    # Fixture ignored by default
    ts.record_outcome("fix1", "sig", ["a"], "quarantine_job", "worker", "fp1", True, True, is_fixture=True)
    s = ts.evaluate("sig", ["a"], "quarantine_job", "worker", "fp1")
    assert s.success_count == 1
    # Fingerprint change ignores old rows
    s_new_fp = ts.evaluate("sig", ["a"], "quarantine_job", "worker", "fp2")
    assert s_new_fp.n_eff == 0.0
    # durable=false counts as failure
    ts.record_outcome("fail1", "sig", ["a"], "quarantine_job", "worker", "fp1", True, durable=False)
    s2 = ts.evaluate("sig", ["a"], "quarantine_job", "worker", "fp1")
    assert s2.failure_count == 1
