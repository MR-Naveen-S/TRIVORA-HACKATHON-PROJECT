"""Signed command verification and PIN-bound approvals (CH8, D19, Plan §4.3)."""

from __future__ import annotations

import hashlib
import hmac
import json
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional

from engine.execute.catalog import ACTION_CATALOG


@dataclass
class PendingApproval:
    incident_id: str
    plan_hash: str
    action: str
    service: str
    params: dict[str, Any]
    issued_at: float
    expires_at: float
    consumed: bool = False
    voided_reason: str = ""


def sign_command(payload: dict[str, Any], secret: str) -> str:
    """Compute canonical HMAC-SHA256 signature over command fields excluding 'sig'."""
    body = {k: v for k, v in payload.items() if k != "sig"}
    canonical = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hmac.new(secret.encode("utf-8"), canonical, hashlib.sha256).hexdigest()


def build_signed_command(
    seq: int,
    action: str,
    params: dict[str, Any],
    incident_id: str,
    plan_hash: str,
    secret: str,
    ttl_s: float = 120.0,
    cmd_id: Optional[str] = None,
    nonce: Optional[str] = None,
) -> dict[str, Any]:
    now = time.time()
    cmd: dict[str, Any] = {
        "id": cmd_id or f"cmd_{uuid.uuid4().hex[:10]}",
        "seq": seq,
        "action": action,
        "params": params,
        "incident_id": incident_id,
        "plan_hash": plan_hash,
        "issued_at": datetime.fromtimestamp(now, tz=timezone.utc).isoformat(),
        "expires_at": datetime.fromtimestamp(now + ttl_s, tz=timezone.utc).isoformat(),
        "nonce": nonce or uuid.uuid4().hex,
    }
    cmd["sig"] = sign_command(cmd, secret)
    return cmd


class CommandVerifier:
    """Enforces HMAC signature, monotonic seq, single-use nonce, expiry, id dedup, and stop precedence."""

    def __init__(self, hmac_secret: str, local_pin: str = "2026") -> None:
        self.hmac_secret = hmac_secret
        self.local_pin = local_pin
        self._lock = threading.RLock()
        self.last_seq: int = 0
        self.seen_nonces: set[str] = set()
        self.executed_cmd_ids: set[str] = set()
        self.pending: dict[str, PendingApproval] = {}

    def register_pending(
        self,
        incident_id: str,
        plan_hash: str,
        action: str,
        service: str,
        params: dict[str, Any],
        ttl_s: float = 120.0,
        now_ts: Optional[float] = None,
    ) -> PendingApproval:
        now = now_ts if now_ts is not None else time.time()
        with self._lock:
            existing = self.pending.get(incident_id)
            if existing and existing.plan_hash != plan_hash and not existing.consumed:
                existing.voided_reason = "approval void: plan changed"
            pa = PendingApproval(
                incident_id=incident_id,
                plan_hash=plan_hash,
                action=action,
                service=service,
                params=params,
                issued_at=now,
                expires_at=now + ttl_s,
            )
            self.pending[incident_id] = pa
            return pa

    def verify_command(
        self,
        cmd: dict[str, Any],
        pin: Optional[str] = None,
        now_ts: Optional[float] = None,
    ) -> tuple[bool, int, str]:
        """Validate a cloud or local command. Returns (ok, http_status, reason)."""
        now = now_ts if now_ts is not None else time.time()
        with self._lock:
            # 1. Signature check (always fail closed)
            expected_sig = sign_command(cmd, self.hmac_secret)
            got_sig = str(cmd.get("sig", ""))
            if not got_sig or not hmac.compare_digest(expected_sig, got_sig):
                return False, 401, "Invalid HMAC signature"

            # 2. Idempotency / duplicate command id
            cmd_id = str(cmd.get("id", ""))
            if not cmd_id:
                return False, 400, "Missing command id"
            if cmd_id in self.executed_cmd_ids:
                return False, 409, f"Duplicate command id '{cmd_id}' already executed"

            # 3. Monotonic seq check
            try:
                seq = int(cmd.get("seq", 0))
            except (TypeError, ValueError):
                return False, 400, "Invalid seq"
            if seq <= self.last_seq:
                return False, 409, f"Stale or out-of-order seq {seq} <= {self.last_seq}"

            # 4. Single-use nonce
            nonce = str(cmd.get("nonce", ""))
            if not nonce or nonce in self.seen_nonces:
                return False, 409, "Missing or reused nonce"

            # 5. Expiry check
            exp_raw = str(cmd.get("expires_at", ""))
            try:
                exp_dt = datetime.fromisoformat(exp_raw.replace("Z", "+00:00"))
                if exp_dt.tzinfo is None:
                    exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                if now > exp_dt.timestamp():
                    return False, 410, "Command expired"
            except ValueError:
                return False, 400, "Invalid expires_at timestamp"

            action = str(cmd.get("action", ""))
            # 6. Stop always wins (D19)
            if action == "stop":
                if pin is not None and pin != self.local_pin:
                    return False, 403, "Invalid PIN for stop"
                self.last_seq = seq
                self.seen_nonces.add(nonce)
                self.executed_cmd_ids.add(cmd_id)
                return True, 200, "Emergency stop accepted"

            # 6b. Reset of the kill switch: same signature/PIN rules as stop
            if action == "reset_stop":
                if pin is not None and pin != self.local_pin:
                    return False, 403, "Invalid PIN for stop reset"
                self.last_seq = seq
                self.seen_nonces.add(nonce)
                self.executed_cmd_ids.add(cmd_id)
                return True, 200, "Emergency stop reset accepted"

            # 7. Inject command allowed for /judge demo harness
            if action == "inject":
                self.last_seq = seq
                self.seen_nonces.add(nonce)
                self.executed_cmd_ids.add(cmd_id)
                return True, 200, "Inject command accepted"

            # 8. Approve / deny must bind to pending incident_id + plan_hash
            if action in ("approve", "deny"):
                if pin is not None and pin != self.local_pin:
                    return False, 403, "Invalid PIN"
                inc_id = str(cmd.get("incident_id", ""))
                pa = self.pending.get(inc_id)
                if not pa:
                    return False, 404, f"No pending approval for incident '{inc_id}'"
                if pa.consumed:
                    return False, 409, "Approval already consumed"
                if now > pa.expires_at:
                    return False, 410, "Approval expired (120s TTL exceeded)"
                if str(cmd.get("plan_hash", "")) != pa.plan_hash:
                    return False, 409, "Approval void: plan changed (plan_hash mismatch)"
                if pa.action not in ACTION_CATALOG:
                    return False, 403, f"Action '{pa.action}' outside local catalog"

                pa.consumed = True
                self.last_seq = seq
                self.seen_nonces.add(nonce)
                self.executed_cmd_ids.add(cmd_id)
                return True, 200, f"Approval {action} accepted"

            # 9. Reject any command naming an action outside local catalog
            if action not in ACTION_CATALOG:
                return False, 403, f"Command action '{action}' outside local catalog"

            return False, 400, f"Unsupported command action '{action}'"
