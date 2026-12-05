"""Allowlisted action catalog and parameter validation (Golden Rule 1 & 4)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

RiskLevel = Literal["low", "medium", "high"]
ALLOWED_SERVICES = frozenset({"gateway", "api", "db", "worker"})


@dataclass(frozen=True)
class ActionSpec:
    name: str
    allowed_services: frozenset[str]
    risk: RiskLevel
    reversible: bool
    undo_action: str


ACTION_CATALOG: dict[str, ActionSpec] = {
    "set_flag": ActionSpec(
        name="set_flag",
        allowed_services=frozenset({"api"}),
        risk="medium",
        reversible=True,
        undo_action="set_flag",
    ),
    "rollback_image": ActionSpec(
        name="rollback_image",
        allowed_services=frozenset({"api", "worker"}),
        risk="medium",
        reversible=True,
        undo_action="rollback_image",
    ),
    "set_config": ActionSpec(
        name="set_config",
        allowed_services=frozenset({"api", "worker"}),
        risk="medium",
        reversible=True,
        undo_action="set_config",
    ),
    "create_index": ActionSpec(
        name="create_index",
        allowed_services=frozenset({"db"}),
        risk="medium",
        reversible=True,
        undo_action="drop_index",
    ),
    "drop_index": ActionSpec(
        name="drop_index",
        allowed_services=frozenset({"db"}),
        risk="medium",
        reversible=True,
        undo_action="create_index",
    ),
    "quarantine_job": ActionSpec(
        name="quarantine_job",
        allowed_services=frozenset({"worker"}),
        risk="low",
        reversible=True,
        undo_action="unquarantine_job",
    ),
    "unquarantine_job": ActionSpec(
        name="unquarantine_job",
        allowed_services=frozenset({"worker"}),
        risk="low",
        reversible=True,
        undo_action="quarantine_job",
    ),
    "replay_job": ActionSpec(
        name="replay_job",
        allowed_services=frozenset({"worker"}),
        risk="high",   # D18: high risk, human only, only after RESOLVED
        reversible=False,
        undo_action="",
    ),
    "scale_api": ActionSpec(
        name="scale_api",
        allowed_services=frozenset({"api"}),
        risk="low",
        reversible=True,
        undo_action="scale_api",
    ),
    "start_service": ActionSpec(
        name="start_service",
        allowed_services=frozenset({"db", "api", "worker", "gateway"}),
        risk="low",
        reversible=True,
        undo_action="stop_service",
    ),
    "restart_service": ActionSpec(
        name="restart_service",
        allowed_services=frozenset({"api", "worker"}),
        risk="low",
        reversible=True,
        undo_action="restart_service",
    ),
    "restart_db": ActionSpec(
        name="restart_db",
        allowed_services=frozenset({"db"}),
        risk="high",
        reversible=True,
        undo_action="restart_db",
    ),
    "escalate": ActionSpec(
        name="escalate",
        allowed_services=ALLOWED_SERVICES,
        risk="high",
        reversible=True,
        undo_action="",
    ),
}

ALLOWED_FLAGS = frozenset({"cache_unbounded"})
ALLOWED_INDEXES = frozenset({"idx_orders_user_id"})
ALLOWED_IMAGE_TAGS = frozenset({"v1", "v2"})


def get_risk(action: str) -> RiskLevel:
    spec = ACTION_CATALOG.get(action)
    return spec.risk if spec else "high"


def validate_action(action: str, service: str, params: dict[str, Any]) -> tuple[bool, str]:
    if action not in ACTION_CATALOG:
        return False, f"Action '{action}' not in allowlisted catalog"
    spec = ACTION_CATALOG[action]
    if service not in spec.allowed_services:
        return False, f"Service '{service}' not allowed for action '{action}'"
    if action == "set_flag":
        if params.get("key") not in ALLOWED_FLAGS:
            return False, f"Flag '{params.get('key')}' not allowlisted"
        if not isinstance(params.get("value"), bool):
            return False, "set_flag value must be boolean"
    elif action == "rollback_image":
        if str(params.get("tag", "")) not in ALLOWED_IMAGE_TAGS:
            return False, f"Image tag '{params.get('tag')}' not allowlisted"
    elif action == "set_config":
        if params.get("key") != "DB_POOL":
            return False, f"Config key '{params.get('key')}' not allowlisted"
        try:
            val = int(params.get("value", 0))
        except (TypeError, ValueError):
            return False, "DB_POOL must be integer"
        if not (2 <= val <= 20):
            return False, f"DB_POOL={val} out of bounds [2..20]"
    elif action in ("create_index", "drop_index"):
        if params.get("index_name") not in ALLOWED_INDEXES:
            return False, f"Index '{params.get('index_name')}' not allowlisted"
    elif action in ("quarantine_job", "unquarantine_job", "replay_job"):
        key = str(params.get("key", "")).strip()
        if not key or len(key) > 128 or any(ch in key for ch in ";|&$`<>"):
            return False, "Invalid job key"
    elif action == "scale_api":
        try:
            rep = int(params.get("replicas", 0))
        except (TypeError, ValueError):
            return False, "replicas must be integer"
        if not (1 <= rep <= 4):
            return False, f"replicas={rep} out of bounds [1..4]"
    return True, "ok"


def catalog_summary() -> list[dict[str, Any]]:
    return [
        {
            "action": s.name,
            "services": sorted(s.allowed_services),
            "risk": s.risk,
            "reversible": s.reversible,
        }
        for s in ACTION_CATALOG.values()
        if s.name not in ("drop_index", "unquarantine_job")
    ]
