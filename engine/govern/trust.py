"""Trust engine — SINGLE SOURCE OF TRUTH for trust constants (CH3, Plan §4.7).

All docs and tests import constants directly from this module.
Trust posterior is a policy signal from observed trials, not a reliability guarantee.
"""

from __future__ import annotations

import math
import sqlite3
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Optional

from scipy.stats import beta as beta_dist

# =====================================================================
# SINGLE SOURCE OF TRUTH CONSTANTS (Plan §4.7)
# =====================================================================
PRIOR_ALPHA: float = 1.0
PRIOR_BETA: float = 1.0

POSTERIOR_MEAN_GATE: dict[str, Optional[float]] = {
    "low": 0.75,
    "medium": 0.85,
    "high": None,       # high risk never auto
}
CI_LOWER_GATE: dict[str, Optional[float]] = {
    "low": 0.60,
    "medium": 0.70,
    "high": None,
}
N_EFF_MIN: dict[str, int] = {
    "low": 3,
    "medium": 5,
    "high": 999,
}
BLAST_MAX: dict[str, float] = {
    "low": 0.30,
    "medium": 0.20,
    "high": 0.0,
}

DECAY_HALF_SCALE_DAYS: float = 30.0
JACCARD_CLUSTER_THRESHOLD: float = 0.60
BUDGET_PER_HOUR: int = 3
BUDGET_PER_DAY: int = 12
FAILED_AUTO_BUDGET_COST: int = 2
AUTO_FAILURE_FREEZE_THRESHOLD: int = 3


@dataclass
class TrustUpdateRow:
    run_id: str
    signature_hash: str
    signature_tokens: tuple[str, ...]
    action: str
    service: str
    fingerprint: str
    verify_pass: bool
    durable: bool
    unsafe_side_effect: bool
    is_auto: bool
    is_fixture: bool
    ts_epoch: float
    ts_iso: str


@dataclass
class TrustSummary:
    signature_hash: str
    action: str
    alpha: float
    beta: float
    posterior_mean: float
    ci_lower_5pct: float
    n_eff: float
    success_count: int
    failure_count: int
    budget_hour_remaining: int
    budget_day_remaining: int
    frozen: bool
    source_run_ids: list[str]
    policy_note: str = "policy signal from observed trials"


def _jaccard(a: set[str], b: set[str]) -> float:
    if not a and not b:
        return 1.0
    union = a | b
    return len(a & b) / len(union) if union else 0.0


class TrustStore:
    """Tracks trust_updates with run_id dedup, 30-day decay, fingerprint scoping, budget & freeze."""

    def __init__(self, db_path: Optional[str] = None) -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self._rows: dict[str, TrustUpdateRow] = {}
        self._auto_events: list[tuple[str, float, int]] = []    # (chain, ts, cost)
        self._auto_failures_by_chain: dict[str, int] = {}
        self.frozen_chains: set[str] = set()
        if self.db_path:
            self._init_db()

    def _init_db(self) -> None:
        with sqlite3.connect(self.db_path) as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS trust_updates (
                    run_id TEXT PRIMARY KEY,
                    signature_hash TEXT NOT NULL,
                    signature_tokens TEXT NOT NULL,
                    action TEXT NOT NULL,
                    service TEXT NOT NULL,
                    fingerprint TEXT NOT NULL,
                    verify_pass INTEGER NOT NULL,
                    durable INTEGER NOT NULL,
                    unsafe_side_effect INTEGER NOT NULL,
                    is_auto INTEGER NOT NULL,
                    is_fixture INTEGER NOT NULL,
                    ts_epoch REAL NOT NULL,
                    ts_iso TEXT NOT NULL
                )
                """
            )
            conn.commit()
            for r in conn.execute("SELECT * FROM trust_updates ORDER BY ts_epoch ASC").fetchall():
                row = TrustUpdateRow(
                    run_id=r[0],
                    signature_hash=r[1],
                    signature_tokens=tuple(r[2].split(",")) if r[2] else (),
                    action=r[3],
                    service=r[4],
                    fingerprint=r[5],
                    verify_pass=bool(r[6]),
                    durable=bool(r[7]),
                    unsafe_side_effect=bool(r[8]),
                    is_auto=bool(r[9]),
                    is_fixture=bool(r[10]),
                    ts_epoch=float(r[11]),
                    ts_iso=r[12],
                )
                self._rows[row.run_id] = row

    def record_outcome(
        self,
        run_id: str,
        signature_hash: str,
        signature_tokens: list[str] | tuple[str, ...],
        action: str,
        service: str,
        fingerprint: str,
        verify_pass: bool,
        durable: bool = True,
        unsafe_side_effect: bool = False,
        is_auto: bool = False,
        is_fixture: bool = False,
        ts_epoch: Optional[float] = None,
    ) -> bool:
        """Record a completed run outcome deduplicated by unique run_id. Returns False if duplicate."""
        with self._lock:
            if run_id in self._rows:
                return False
            now_ep = ts_epoch if ts_epoch is not None else time.time()
            now_iso = datetime.fromtimestamp(now_ep, tz=timezone.utc).isoformat()
            row = TrustUpdateRow(
                run_id=run_id,
                signature_hash=signature_hash,
                signature_tokens=tuple(sorted(set(signature_tokens))),
                action=action,
                service=service,
                fingerprint=fingerprint,
                verify_pass=verify_pass,
                durable=durable,
                unsafe_side_effect=unsafe_side_effect,
                is_auto=is_auto,
                is_fixture=is_fixture,
                ts_epoch=now_ep,
                ts_iso=now_iso,
            )
            self._rows[run_id] = row

            chain = f"{service}:{action}"
            if is_auto:
                success = verify_pass and durable and (not unsafe_side_effect)
                cost = 1 if success else FAILED_AUTO_BUDGET_COST
                self._auto_events.append((chain, now_ep, cost))
                if not success:
                    self._auto_failures_by_chain[chain] = self._auto_failures_by_chain.get(chain, 0) + 1
                    if self._auto_failures_by_chain[chain] >= AUTO_FAILURE_FREEZE_THRESHOLD:
                        self.frozen_chains.add(chain)
            if unsafe_side_effect:
                self.frozen_chains.add(chain)

            if self.db_path:
                with sqlite3.connect(self.db_path) as conn:
                    conn.execute(
                        "INSERT OR IGNORE INTO trust_updates VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (
                            row.run_id,
                            row.signature_hash,
                            ",".join(row.signature_tokens),
                            row.action,
                            row.service,
                            row.fingerprint,
                            int(row.verify_pass),
                            int(row.durable),
                            int(row.unsafe_side_effect),
                            int(row.is_auto),
                            int(row.is_fixture),
                            row.ts_epoch,
                            row.ts_iso,
                        ),
                    )
                    conn.commit()
            return True

    def clear_all(self, keep_fixtures: bool = False) -> None:
        with self._lock:
            if keep_fixtures:
                self._rows = {k: v for k, v in self._rows.items() if v.is_fixture}
            else:
                self._rows.clear()
            self._auto_events.clear()
            self._auto_failures_by_chain.clear()
            self.frozen_chains.clear()
            if self.db_path:
                with sqlite3.connect(self.db_path) as conn:
                    if keep_fixtures:
                        conn.execute("DELETE FROM trust_updates WHERE is_fixture=0")
                    else:
                        conn.execute("DELETE FROM trust_updates")
                    conn.commit()

    def reset_budget(self) -> None:
        with self._lock:
            self._auto_events.clear()

    def freeze_chain(self, chain: str) -> None:
        with self._lock:
            self.frozen_chains.add(chain)

    def unfreeze_chain(self, chain: str) -> None:
        with self._lock:
            self.frozen_chains.discard(chain)
            self._auto_failures_by_chain.pop(chain, None)

    def budget_remaining(self, chain: str, now_epoch: Optional[float] = None) -> tuple[int, int]:
        now = now_epoch if now_epoch is not None else time.time()
        with self._lock:
            hour_used = sum(cost for ch, ts, cost in self._auto_events if ch == chain and (now - ts) <= 3600.0)
            day_used = sum(cost for ch, ts, cost in self._auto_events if ch == chain and (now - ts) <= 86400.0)
            return max(0, BUDGET_PER_HOUR - hour_used), max(0, BUDGET_PER_DAY - day_used)

    def evaluate(
        self,
        signature_hash: str,
        signature_tokens: list[str] | tuple[str, ...],
        action: str,
        service: str,
        fingerprint: str,
        include_fixtures: bool = False,
        now_epoch: Optional[float] = None,
    ) -> TrustSummary:
        now = now_epoch if now_epoch is not None else time.time()
        target_tokens = set(signature_tokens)
        chain = f"{service}:{action}"

        with self._lock:
            alpha = PRIOR_ALPHA
            beta_param = PRIOR_BETA
            n_eff = 0.0
            succ = 0
            fail = 0
            source_ids: list[str] = []

            for row in self._rows.values():
                if row.is_fixture and not include_fixtures:
                    continue
                if row.fingerprint != fingerprint:
                    continue
                if row.action != action or row.service != service:
                    continue
                # Match exact signature hash or Jaccard >= 0.60
                if row.signature_hash != signature_hash:
                    if _jaccard(target_tokens, set(row.signature_tokens)) < JACCARD_CLUSTER_THRESHOLD:
                        continue

                age_days = max(0.0, (now - row.ts_epoch) / 86400.0)
                weight = math.exp(-age_days / DECAY_HALF_SCALE_DAYS)
                n_eff += weight
                source_ids.append(row.run_id)
                if row.verify_pass and row.durable and not row.unsafe_side_effect:
                    alpha += weight
                    succ += 1
                else:
                    beta_param += weight
                    fail += 1

            mean = alpha / (alpha + beta_param)
            ci_lower = float(beta_dist.ppf(0.05, alpha, beta_param))
            hr_rem, day_rem = self.budget_remaining(chain, now)

            return TrustSummary(
                signature_hash=signature_hash,
                action=action,
                alpha=round(alpha, 4),
                beta=round(beta_param, 4),
                posterior_mean=round(mean, 4),
                ci_lower_5pct=round(ci_lower, 4),
                n_eff=round(n_eff, 4),
                success_count=succ,
                failure_count=fail,
                budget_hour_remaining=hr_rem,
                budget_day_remaining=day_rem,
                frozen=(chain in self.frozen_chains),
                source_run_ids=source_ids,
            )

    def all_rows(self) -> list[dict[str, Any]]:
        with self._lock:
            return [
                {
                    "run_id": r.run_id,
                    "signature_hash": r.signature_hash,
                    "action": r.action,
                    "service": r.service,
                    "fingerprint": r.fingerprint,
                    "verify_pass": r.verify_pass,
                    "durable": r.durable,
                    "unsafe_side_effect": r.unsafe_side_effect,
                    "is_auto": r.is_auto,
                    "is_fixture": r.is_fixture,
                    "ts_iso": r.ts_iso,
                }
                for r in self._rows.values()
            ]
