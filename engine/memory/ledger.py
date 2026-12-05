"""Tamper-evident Proof Ledger (SHA-256 hash chain + Ed25519 signature, CH14, D14)."""

from __future__ import annotations

import base64
import hashlib
import json
import sqlite3
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


@dataclass
class LedgerEntry:
    seq: int
    incident_id: str
    ts: str
    prev_hash: str
    entry_hash: str
    signature_b64: str
    public_key_b64: str
    bundle: dict[str, Any]


class ProofLedger:
    """Append-only SHA-256 hash chain with Ed25519 signatures and tamper verification."""

    def __init__(self, db_path: Optional[str] = None) -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self._private_key = Ed25519PrivateKey.generate()
        self._public_bytes = self._private_key.public_key().public_bytes_raw()
        self._public_b64 = base64.b64encode(self._public_bytes).decode("ascii")
        self.entries: list[LedgerEntry] = []
        if self.db_path:
            self._init_db()

    def _init_db(self) -> None:
        with sqlite3.connect(self.db_path) as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ledger (
                    seq INTEGER PRIMARY KEY,
                    incident_id TEXT NOT NULL,
                    ts TEXT NOT NULL,
                    prev_hash TEXT NOT NULL,
                    entry_hash TEXT NOT NULL,
                    signature_b64 TEXT NOT NULL,
                    public_key_b64 TEXT NOT NULL,
                    bundle_json TEXT NOT NULL
                )
                """
            )
            conn.commit()
            rows = conn.execute("SELECT seq, incident_id, ts, prev_hash, entry_hash, signature_b64, public_key_b64, bundle_json FROM ledger ORDER BY seq ASC").fetchall()
            for r in rows:
                self.entries.append(LedgerEntry(
                    seq=int(r[0]),
                    incident_id=r[1],
                    ts=r[2],
                    prev_hash=r[3],
                    entry_hash=r[4],
                    signature_b64=r[5],
                    public_key_b64=r[6],
                    bundle=json.loads(r[7]),
                ))

    def append(self, incident_id: str, bundle: dict[str, Any]) -> LedgerEntry:
        with self._lock:
            seq = (self.entries[-1].seq + 1) if self.entries else 1
            prev_hash = self.entries[-1].entry_hash if self.entries else ("0" * 64)
            ts = datetime.now(timezone.utc).isoformat()
            payload_str = canonical_json({"seq": seq, "incident_id": incident_id, "ts": ts, "bundle": bundle})
            entry_hash = hashlib.sha256((prev_hash + payload_str).encode("utf-8")).hexdigest()
            sig_b64 = base64.b64encode(self._private_key.sign(entry_hash.encode("utf-8"))).decode("ascii")

            entry = LedgerEntry(
                seq=seq,
                incident_id=incident_id,
                ts=ts,
                prev_hash=prev_hash,
                entry_hash=entry_hash,
                signature_b64=sig_b64,
                public_key_b64=self._public_b64,
                bundle=bundle,
            )
            self.entries.append(entry)
            if self.db_path:
                with sqlite3.connect(self.db_path) as conn:
                    conn.execute(
                        "INSERT INTO ledger VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (seq, incident_id, ts, prev_hash, entry_hash, sig_b64, self._public_b64, canonical_json(bundle)),
                    )
                    conn.commit()
            return entry

    def verify_chain(self) -> tuple[bool, str]:
        """Recompute every hash in the chain and report tampering if any mismatch is found."""
        with self._lock:
            prev = "0" * 64
            for entry in self.entries:
                if entry.prev_hash != prev:
                    return False, f"Chain break at seq={entry.seq}: prev_hash mismatch"
                payload_str = canonical_json({
                    "seq": entry.seq,
                    "incident_id": entry.incident_id,
                    "ts": entry.ts,
                    "bundle": entry.bundle,
                })
                expected = hashlib.sha256((prev + payload_str).encode("utf-8")).hexdigest()
                if entry.entry_hash != expected:
                    return False, f"Tamper detected at seq={entry.seq} (incident {entry.incident_id}): entry_hash mismatch"
                prev = entry.entry_hash
            return True, f"Verified {len(self.entries)} ledger entries cleanly"

    def render_postmortem(self, bundle: dict[str, Any]) -> dict[str, Any]:
        """Auto-render structured postmortem from a CH14 ProofBundle (R5)."""
        return {
            "incident_id": bundle.get("incident_id"),
            "title": f"[{bundle.get('priority', 'P2')}] {bundle.get('root_service', 'unknown')}: {bundle.get('what_happened', '')}",
            "state": bundle.get("state"),
            "root_cause": bundle.get("why_it_happened"),
            "effective_confidence": bundle.get("effective_confidence"),
            "action_taken": f"{bundle.get('action')} on {bundle.get('service')} ({bundle.get('plan_hash')})",
            "actor": bundle.get("approval_actor"),
            "twin_proof": {
                "tfi": bundle.get("tfi"),
                "coverage": bundle.get("coverage"),
                "effect": bundle.get("cft_effect"),
                "ci": [bundle.get("cft_ci_lower"), bundle.get("cft_ci_upper")],
                "uncertainty": bundle.get("uncertainty_label"),
            },
            "verification": bundle.get("verify_conditions"),
            "durability": bundle.get("durability"),
            "trust_after": bundle.get("trust_update"),
            "failed_plans": bundle.get("failed_plans", []),
            "cost_usd": bundle.get("cost_usd", 0.0),
            "timeline": bundle.get("timeline", []),
        }
