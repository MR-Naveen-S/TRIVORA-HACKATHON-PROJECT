"""Containerized idempotent background worker."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import time
from pathlib import Path

DB_PATH = Path(os.environ.get("VICTIM_DB", "/state/victim.db"))


def run_once() -> None:
    with sqlite3.connect(str(DB_PATH)) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT * FROM jobs WHERE status='pending' ORDER BY id ASC LIMIT 5").fetchall()
        for row in rows:
            payload = json.loads(row["payload_json"])
            if payload.get("poison"):
                conn.execute("UPDATE jobs SET attempts=attempts+1, last_error='Poison payload' WHERE id=?", (row["id"],))
                conn.commit()
                print(json.dumps({"level": "ERROR", "service": "worker", "message": f"Poison job {row['idempotency_key']}"}), flush=True)
                sys.exit(1)
            conn.execute("UPDATE jobs SET status='processed', processed_at=datetime('now') WHERE id=?", (row["id"],))
        conn.commit()


if __name__ == "__main__":
    while True:
        try:
            run_once()
        except Exception as exc:
            print(json.dumps({"level": "ERROR", "service": "worker", "message": str(exc)}), flush=True)
        time.sleep(1.0)
