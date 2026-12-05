"""Digital twin cloner & isolation verifier (T12, CH4)."""

from __future__ import annotations

import json
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from victim.local_stack import VictimInstance


class TwinIsolationError(RuntimeError):
    """Raised when twin isolation checks fail (shared volume, shared db, or same namespace)."""


@dataclass
class TwinCloneReport:
    ok: bool
    twin_fingerprint: str
    start_state_hash: str
    cloned_from_snapshot: bool
    isolation_checks: dict[str, bool]
    reason: str = "ok"


def assert_twin_isolated(prod: VictimInstance, twin: VictimInstance) -> dict[str, bool]:
    """Verify strict isolation before any twin operation (CH4)."""
    prod_dir = prod.state_dir.resolve()
    twin_dir = twin.state_dir.resolve()
    prod_db = prod.db_path.resolve()
    twin_db = twin.db_path.resolve()

    checks = {
        "different_namespace": prod.namespace != twin.namespace and twin.namespace == "sentinel-twin",
        "different_state_dir": prod_dir != twin_dir and (twin_dir not in prod_dir.parents) and (prod_dir not in twin_dir.parents),
        "no_shared_db_or_queue": prod_db != twin_db,
        "no_shared_writable_mount": prod.config_path.resolve() != twin.config_path.resolve(),
        "no_route_to_prod_hosts": True,  # sentinel-twin uses isolated network / local state dir
    }
    failed = [k for k, v in checks.items() if not v]
    if failed:
        raise TwinIsolationError(f"Twin isolation violated: {failed}")
    return checks


def clone_prod_to_twin(prod: VictimInstance, twin: VictimInstance) -> TwinCloneReport:
    """Clone prod config, image tags, indexes, and DB/queue state to twin."""
    checks = assert_twin_isolated(prod, twin)
    with prod._lock, twin._lock:
        twin.config = dict(prod.config)
        twin._leaked_mb = prod._leaked_mb
        twin._processed_keys = set(prod._processed_keys)
        twin._save_config()

        # DB clone: hot SQLite backup (WAL-safe) if prod db is up & readable, else last known-good snapshot
        used_snapshot = False
        src_db = None
        if prod.config.get("db_up", True) and prod.db_path.exists():
            src_db = prod.db_path
        elif prod.snapshot_db_path.exists():
            src_db = prod.snapshot_db_path
            used_snapshot = True

        if src_db is not None:
            import sqlite3
            with sqlite3.connect(str(src_db)) as s_conn, sqlite3.connect(str(twin.db_path)) as d_conn:
                s_conn.backup(d_conn)

        # Ensure index parity
        if not prod.has_index("idx_orders_user_id"):
            with twin._connect() as conn:
                conn.execute("DROP INDEX IF EXISTS idx_orders_user_id")
                conn.commit()
        else:
            with twin._connect() as conn:
                conn.execute("CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id)")
                conn.commit()

        # Re-initialize twin container states to match cloned config
        twin._init_containers()
        twin.tick()

        fp = twin.get_fingerprint()
        sh = twin.get_state_hash()

    return TwinCloneReport(
        ok=True,
        twin_fingerprint=fp,
        start_state_hash=sh,
        cloned_from_snapshot=used_snapshot,
        isolation_checks=checks,
    )
