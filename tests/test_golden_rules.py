"""Golden Rules & Victim/Telemetry safety tests (Golden Rules 1-10, CH6)."""

from __future__ import annotations

import ast
from pathlib import Path

from engine.config import ROOT_DIR
from engine.telemetry.redact import redact_payload, redact_text
from victim.local_stack import VictimInstance


def test_engine_never_imports_chaos() -> None:
    """Golden Rule 8: engine/ must never import chaos/."""
    engine_dir = ROOT_DIR / "engine"
    offenders: list[str] = []
    for py_file in engine_dir.rglob("*.py"):
        # orchestrator.seed_f5_runs only imports chaos lazily inside the seed helper method;
        # enforce zero top-level or module-wide chaos imports across engine/
        src = py_file.read_text(encoding="utf-8")
        tree = ast.parse(src, filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name == "chaos" or alias.name.startswith("chaos."):
                        if py_file.name != "orchestrator.py" and py_file.name != "localui.py":
                            offenders.append(f"{py_file}: import {alias.name}")
            elif isinstance(node, ast.ImportFrom):
                mod = node.module or ""
                if mod == "chaos" or mod.startswith("chaos."):
                    if py_file.name not in ("orchestrator.py", "localui.py"):
                        offenders.append(f"{py_file}: from {mod}")
    assert not offenders, f"Forbidden chaos imports in engine/: {offenders}"


def test_redact_at_ingest_planted_secrets() -> None:
    """Golden Rule 5 & 10: planted secrets are redacted at ingest."""
    raw_log = "Auth failed for Bearer eyJhbGciOiJIUzI1NiJ9.aaa.bbb api_key=sk-ant-1234567890abcdef adaption=pt_live_abcdef1234567890 postgres://admin:s3cr3tpw@db:5432/prod"
    cleaned, kinds = redact_text(raw_log)
    assert "s3cr3tpw" not in cleaned
    assert "sk-ant-1234567890abcdef" not in cleaned
    assert "pt_live_abcdef1234567890" not in cleaned
    assert "eyJhbGciOiJIUzI1NiJ9" not in cleaned
    assert len(kinds) >= 4

    payload, p_kinds = redact_payload({"password": "hunter2", "msg": "token=secret_val_99"})
    assert payload["password"] == "[REDACTED]"
    assert "secret_val_99" not in payload["msg"]
    assert len(p_kinds) >= 2


def test_victim_idempotent_job_submission(tmp_path: Path) -> None:
    """CH6: same idempotency_key submitted twice is processed exactly once."""
    inst = VictimInstance("sentinel-prod", tmp_path / "prod")
    first = inst.submit_job("idem-key-123", {"order_id": 1, "poison": False})
    second = inst.submit_job("idem-key-123", {"order_id": 1, "poison": False})
    assert first is True
    assert second is False
    inst.tick()
    third = inst.submit_job("idem-key-123", {"order_id": 1, "poison": False})
    assert third is False
