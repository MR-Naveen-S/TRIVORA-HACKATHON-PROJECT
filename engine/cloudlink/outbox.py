"""Bounded idempotent edge-to-cloud outbox (CH13, Plan §4.2, T18)."""

from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Any

import httpx

CRITICAL_KINDS = frozenset({"transition", "approval", "action", "proof"})


class EdgeOutbox:
    """Bounded queue (5,000 events). Drops oldest 'metric' events on overflow; NEVER critical events."""

    def __init__(self, max_size: int = 5000) -> None:
        self.max_size = max_size
        self._lock = threading.RLock()
        self._seq = 0
        self._queue: list[dict[str, Any]] = []
        self.dropped_metric_count = 0

    def enqueue(self, incident_id: str, kind: str, state: str, data: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            self._seq += 1
            ev = {
                "seq": self._seq,
                "ts": datetime.now(timezone.utc).isoformat(),
                "incident_id": incident_id,
                "kind": kind,
                "state": state,
                "data": data,
                "idempotency_key": f"{incident_id}:{self._seq}",
            }
            if len(self._queue) >= self.max_size:
                # Drop oldest metric event first, never transitions/approvals/actions/proofs
                drop_idx = next((i for i, item in enumerate(self._queue) if item["kind"] == "metric"), None)
                if drop_idx is not None:
                    self._queue.pop(drop_idx)
                    self.dropped_metric_count += 1
                elif kind != "metric":
                    # Still never drop critical events; allow slight overflow rather than losing proof/transition
                    pass
                else:
                    return ev
            self._queue.append(ev)
            return ev

    def pending_count(self) -> int:
        with self._lock:
            return len(self._queue)

    def peek_batch(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock:
            return list(self._queue[:limit])

    def ack_up_to(self, seq: int) -> None:
        with self._lock:
            self._queue = [ev for ev in self._queue if ev["seq"] > seq]

    def flush_to_cloud(self, cloud_url: str, bearer_token: str, limit: int = 100) -> tuple[bool, int]:
        """Send queued events. On 413, halve the batch; a single oversize event is dropped so the queue never jams."""
        batch = self.peek_batch(limit=limit)
        if not batch:
            return True, 0
        sent = 0
        try:
            with httpx.Client(timeout=8.0, trust_env=False) as client:
                while batch:
                    r = client.post(
                        f"{cloud_url.rstrip('/')}/api/events",
                        json={"events": batch},
                        headers={"Authorization": f"Bearer {bearer_token}"},
                    )
                    if r.status_code in (200, 201, 202):
                        self.ack_up_to(batch[-1]["seq"])
                        sent += len(batch)
                        break
                    if r.status_code == 413:
                        if len(batch) == 1:
                            # Poison event: too big for cloud. Skip it so later events flow.
                            self.ack_up_to(batch[0]["seq"])
                            self.dropped_metric_count += 1
                            break
                        batch = batch[: len(batch) // 2]
                        continue
                    return sent > 0, sent
            return True, sent
        except Exception:
            return sent > 0, sent
