"""Incident state machine with transition audit trail and restart safety (Plan §3)."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

IncidentState = Literal[
    "WATCHING",
    "DETECTED",
    "TRIAGED",
    "DIAGNOSING",
    "REHEARSING",
    "GATED",
    "AWAITING_APPROVAL",
    "EXECUTING",
    "VERIFYING",
    "SOAKING",
    "RESOLVED",
    "ROLLING_BACK",
    "ESCALATED",
    "FROZEN",
]

TERMINAL_STATES = frozenset({"RESOLVED", "ESCALATED", "FROZEN"})


@dataclass
class TransitionRecord:
    ts: str
    incident_id: str
    from_state: str
    to_state: str
    actor: str
    data_hash: str
    note: str = ""


def hash_data(data: Any) -> str:
    return hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode("utf-8")).hexdigest()[:16]


class IncidentStateMachine:
    """Manages state transitions and enforces restart-safety (open -> ESCALATED)."""

    def __init__(self) -> None:
        self.states: dict[str, IncidentState] = {}
        self.history: list[TransitionRecord] = []

    def transition(
        self,
        incident_id: str,
        to_state: IncidentState,
        actor: str = "orchestrator",
        data: Any = None,
        note: str = "",
    ) -> TransitionRecord:
        prev = self.states.get(incident_id, "WATCHING")
        self.states[incident_id] = to_state
        rec = TransitionRecord(
            ts=datetime.now(timezone.utc).isoformat(),
            incident_id=incident_id,
            from_state=prev,
            to_state=to_state,
            actor=actor,
            data_hash=hash_data(data or {}),
            note=note,
        )
        self.history.append(rec)
        return rec

    def mark_open_escalated_on_restart(self) -> list[TransitionRecord]:
        """On engine restart, move any non-terminal open incident to ESCALATED (Plan §3)."""
        recs: list[TransitionRecord] = []
        for inc_id, st in list(self.states.items()):
            if st not in TERMINAL_STATES and st != "WATCHING":
                recs.append(self.transition(inc_id, "ESCALATED", actor="restart_guard", note="Engine restarted while incident open"))
        return recs
