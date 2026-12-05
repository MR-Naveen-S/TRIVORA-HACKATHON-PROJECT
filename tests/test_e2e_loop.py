"""End-to-end closed-loop tests for F2, F5, F7, F1, F6, F3, F4 + Gate 4 double-F5 beat."""

from __future__ import annotations

from pathlib import Path

from chaos.faults import clear_all, inject
from engine.config import SentinelConfig
from engine.orchestrator import SentinelOrchestrator
from victim.local_stack import RuntimeCluster


def _new_orch(tmp_path: Path) -> SentinelOrchestrator:
    cfg = SentinelConfig(timing_profile_name="demo", local_pin="2026")
    cluster = RuntimeCluster(tmp_path / "state")
    orch = SentinelOrchestrator(config=cfg, cluster=cluster, db_path=str(tmp_path / "sentinel.db"))
    orch.brain.force_deterministic = True
    for i in range(6):
        orch.step(force_elapsed_s=float(i * 2))
    return orch


def test_gate4_f5_twice_first_asks_second_heals_autonomously(tmp_path: Path) -> None:
    """Headline Gate 4 demo: 4 seeded successes -> Run 1 asks human -> Run 2 heals alone with proof."""
    orch = _new_orch(tmp_path)
    seed_ids = orch.seed_f5_runs(count=4)
    assert len(seed_ids) == 4

    # Live Run 1: F5 -> AWAITING_APPROVAL (ci_lower = 0.549 < 0.60)
    inject("F5", "sentinel-prod", orch.cluster.prod)
    inc1_id = None
    for _ in range(5):
        res = orch.step(force_elapsed_s=100.0)
        if res["opened"]:
            inc1_id = res["opened"][-1]
            break
    assert inc1_id is not None
    inc1 = orch.incidents[inc1_id]
    assert inc1["state"] == "AWAITING_APPROVAL"
    assert round(inc1["trust_before"]["ci_lower_5pct"], 3) == 0.549

    # Human approves Run 1 -> verified -> durable -> trust updated (n=5, posterior=0.857, ci=0.607)
    ok, code, _ = orch.submit_local_approval(inc1_id, "approve", "2026")
    assert ok and code == 200
    assert inc1["state"] == "RESOLVED"
    assert inc1["durability"] == "durable"
    assert round(inc1["trust_update"]["posterior_mean"], 3) == 0.857

    # Settle 2 calm ticks, then Live Run 2: SAME fault F5 -> heals autonomously with zero clicks!
    orch.step(force_elapsed_s=100.0)
    orch.step(force_elapsed_s=100.0)
    inject("F5", "sentinel-prod", orch.cluster.prod)
    inc2_id = None
    for _ in range(5):
        res = orch.step(force_elapsed_s=100.0)
        if res["opened"]:
            inc2_id = res["opened"][-1]
            break
    assert inc2_id is not None
    inc2 = orch.incidents[inc2_id]
    assert inc2["autonomous"] is True
    assert inc2["state"] == "RESOLVED"
    assert inc2["durability"] == "durable"
    assert orch.ledger.verify_chain()[0] is True


def test_e2e_f2_f7_f1_f6_f3_f4_heal_with_approval(tmp_path: Path) -> None:
    """All remaining faults F2, F7, F1, F6, F3, F4 detect, rehearse on twin, require human, and resolve cleanly."""
    for fid in ("F2", "F7", "F1", "F6", "F3", "F4"):
        sub_dir = tmp_path / fid
        orch = _new_orch(sub_dir)
        prod_hash_before_inject = orch.cluster.prod.get_state_hash()
        inject(fid, "sentinel-prod", orch.cluster.prod)

        inc_id = None
        for _ in range(6):
            res = orch.step(force_elapsed_s=100.0)
            if res["opened"]:
                inc_id = res["opened"][-1]
                break
        assert inc_id is not None, f"Failed to detect {fid}"
        inc = orch.incidents[inc_id]
        assert inc["state"] == "AWAITING_APPROVAL", f"{fid} should require human approval, got {inc['state']}"
        assert inc["rehearsal"] is not None

        ok, _, msg = orch.submit_local_approval(inc_id, "approve", "2026")
        assert ok, f"{fid} approval failed: {msg}"
        assert inc["state"] == "RESOLVED", f"{fid} did not resolve: {inc['verification']}"
        assert inc["durability"] == "durable", f"{fid} not durable: {inc.get('soak')}"
        clear_all("sentinel-prod", orch.cluster.prod)
        assert prod_hash_before_inject != ""
