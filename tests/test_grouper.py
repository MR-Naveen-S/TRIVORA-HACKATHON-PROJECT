"""Detection & D23/CH9 grouper tests."""

from __future__ import annotations

from pathlib import Path

from chaos.faults import clear_all, inject
from engine.detect.depmap import DependencyMap
from engine.detect.grouper import AlertGrouper
from engine.detect.spotter import Alert, AnomalySpotter
from victim.local_stack import VictimInstance


def test_five_calm_minutes_zero_alerts(tmp_path: Path) -> None:
    inst = VictimInstance("sentinel-prod", tmp_path / "prod")
    spotter = AnomalySpotter(warmup_s=10.0)
    # 10s warmup (5 samples) + 5 minutes calm (150 samples at 2s)
    alerts = []
    for i in range(155):
        m = inst.tick()
        alerts.extend(spotter.observe(m, elapsed_s=float(i * 2)))
    assert alerts == []


def test_f7_groups_to_single_incident_db_upstream() -> None:
    grouper = AlertGrouper(DependencyMap())
    alerts = [
        Alert("a1", "2026-12-05T10:00:00Z", "db", "container_status", 0, 1, 10, "critical", "db down", ["e_1"]),
        Alert("a2", "2026-12-05T10:00:02Z", "api", "error_rate", 0.95, 0.002, 10, "critical", "api errors", ["m_1"]),
        Alert("a3", "2026-12-05T10:00:03Z", "worker", "error_rate", 0.85, 0.002, 10, "critical", "worker errors", ["m_2"]),
    ]
    opened = grouper.ingest(alerts, now_ts=1000.0)
    assert len(opened) == 1
    assert opened[0].root_candidate == "db"
    assert "db upstream" in opened[0].reason


def test_f2_and_f5_with_healthy_db_stay_separate() -> None:
    grouper = AlertGrouper(DependencyMap())
    alerts = [
        Alert("a1", "2026-12-05T10:00:00Z", "api", "error_rate", 0.45, 0.002, 10, "critical", "api 500s", ["e_img"]),
        Alert("a2", "2026-12-05T10:00:01Z", "worker", "restarts", 3, 0, 8, "critical", "worker crash", ["q_job"]),
    ]
    opened = grouper.ingest(alerts, now_ts=1000.0)
    assert len(opened) == 2


def test_duplicate_telemetry_no_duplicate_alert(tmp_path: Path) -> None:
    inst = VictimInstance("sentinel-prod", tmp_path / "prod")
    spotter = AnomalySpotter(warmup_s=4.0)
    for i in range(4):
        spotter.observe(inst.tick(), elapsed_s=float(i * 2))
    inject("F7", "sentinel-prod", inst)
    m = inst.tick()
    a1 = spotter.observe(m, elapsed_s=12.0)
    a2 = spotter.observe(m, elapsed_s=12.0)
    assert len(a1) >= 1
    assert a2 == []


def test_removed_edge_marks_possible_relation() -> None:
    dm = DependencyMap()
    dm.remove_edge("api", "db")
    grouper = AlertGrouper(dm)
    alerts = [
        Alert("a1", "2026-12-05T10:00:00Z", "db", "container_status", 0, 1, 10, "critical", "db down", ["e_1"]),
        Alert("a2", "2026-12-05T10:00:02Z", "api", "error_rate", 0.95, 0.002, 10, "critical", "api errors", ["m_1"]),
    ]
    opened = grouper.ingest(alerts, now_ts=1000.0)
    assert len(opened) == 2
    assert "possible relation" in opened[1].possible_relation
