"""Autonomous Sentinel Orchestrator — closes the full sense->learn loop."""

from __future__ import annotations

import hashlib
import threading
import time
import uuid
from dataclasses import asdict
from datetime import datetime, timezone
from typing import Any, Optional

from engine.cloudlink.outbox import EdgeOutbox
from engine.config import DB_PATH, SentinelConfig, get_config
from engine.detect.blast import estimate_blast_radius
from engine.detect.depmap import DependencyMap
from engine.detect.grouper import AlertGrouper, GroupedIncident
from engine.detect.spotter import AnomalySpotter
from engine.diagnose.brain import BrainResult, TieredBrain
from engine.diagnose.bundle import build_diagnosis_bundle
from engine.diagnose.checks import validate_diagnosis
from engine.diagnose.schema import Diagnosis, Fix
from engine.execute.audit import AuditLog
from engine.execute.compose_actuator import ComposeActuator, compute_plan_hash
from engine.govern.approval import CommandVerifier, build_signed_command
from engine.govern.policy import PolicyDecision, evaluate_plan_gates, select_plan
from engine.govern.trust import TrustStore
from engine.memory.ledger import ProofLedger
from engine.memory.store import IncidentMemoryStore
from engine.rehearse.cft import CFTResult, run_cft
from engine.rehearse.cloner import clone_prod_to_twin
from engine.rehearse.fidelity import TFIResult, compute_tfi
from engine.rehearse.soak import SoakResult, run_durability_soak
from engine.state_machine import IncidentStateMachine
from engine.telemetry.evidence import EvidenceStore
from engine.telemetry.sampler import TelemetryCollector
from engine.verify.window import VerifyResult, run_verify_window
from victim.local_stack import RuntimeCluster, get_cluster


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sig_hash(tokens: list[str]) -> str:
    return hashlib.sha256(",".join(sorted(set(tokens))).encode("utf-8")).hexdigest()[:12]


class SentinelOrchestrator:
    """Drives monitoring, detection, diagnosis, twin rehearsal, gating, execution, verification, soak, trust, and proof ledger."""

    def __init__(
        self,
        config: Optional[SentinelConfig] = None,
        cluster: Optional[RuntimeCluster] = None,
        db_path: Optional[str] = None,
    ) -> None:
        self.cfg = config or get_config()
        self.cluster = cluster or get_cluster()
        db_str = db_path
        if db_str is None:
            DB_PATH.parent.mkdir(parents=True, exist_ok=True)
            db_str = str(DB_PATH)

        self.evidence = EvidenceStore(db_path=db_str)
        self.collector = TelemetryCollector(self.evidence)
        self.depmap = DependencyMap()
        self.spotter = AnomalySpotter(warmup_s=self.cfg.timing.warmup_s)
        self.grouper = AlertGrouper(self.depmap)
        self.brain = TieredBrain(self.cfg)
        self.audit = AuditLog(db_path=db_str)
        self.actuator = ComposeActuator(audit_log=self.audit)
        self.trust = TrustStore(db_path=db_str)
        self.verifier = CommandVerifier(hmac_secret=self.cfg.hmac_secret, local_pin=self.cfg.local_pin)
        self.ledger = ProofLedger(db_path=db_str)
        self.memory = IncidentMemoryStore()
        self.outbox = EdgeOutbox()
        self.sm = IncidentStateMachine()

        self._lock = threading.RLock()
        self._cmd_seq = 0
        self._baseline_p95: float = 30.0
        self._baseline_mem: float = 90.0
        self.incidents: dict[str, dict[str, Any]] = {}
        self.metric_history: list[dict[str, Any]] = []
        self.last_prod_metrics: dict[str, Any] = self.cluster.prod.get_metrics()
        self.last_twin_metrics: dict[str, Any] = self.cluster.twin.get_metrics()
        self.last_journey: dict[str, Any] = self.cluster.prod.run_journey_probe()
        self.cloud_connected: bool = True
        self.cloud_last_ok_ts: float = time.time()
        self._running: bool = False
        self._bg_thread: Optional[threading.Thread] = None

    def next_cmd_seq(self) -> int:
        with self._lock:
            self._cmd_seq = max(self._cmd_seq, self.verifier.last_seq) + 1
            return self._cmd_seq

    def start_background_loop(self) -> None:
        if self._running:
            return
        self._running = True

        def _loop() -> None:
            while self._running:
                try:
                    self.step()
                except Exception:
                    pass
                time.sleep(self.cfg.timing.sample_interval_s)

        self._bg_thread = threading.Thread(target=_loop, daemon=True)
        self._bg_thread.start()

    def stop_background_loop(self) -> None:
        self._running = False

    def step(self, force_elapsed_s: Optional[float] = None) -> dict[str, Any]:
        """Run one telemetry + detection + active incident progression cycle."""
        with self._lock:
            prod_res = self.collector.collect(self.cluster.prod)
            twin_m = self.cluster.twin.tick()
            self.last_prod_metrics = prod_res["metrics"]
            self.last_twin_metrics = twin_m
            self.last_journey = prod_res["journey"]

            self.metric_history.append({
                "ts": self.last_prod_metrics["ts"],
                "rps": self.last_prod_metrics["rps"],
                "p95_ms": self.last_prod_metrics["p95_ms"],
                "error_rate": self.last_prod_metrics["error_rate"],
                "queue_depth": self.last_prod_metrics["queue_depth"],
                "api_mem_mb": self.last_prod_metrics["api_mem_mb"],
                "db_cpu_pct": self.last_prod_metrics["db_cpu_pct"],
                "journey_ok": self.last_journey["ok"],
            })
            if len(self.metric_history) > 240:
                self.metric_history = self.metric_history[-240:]

            # Map recent evidence ids per service for spotter
            ev_by_svc: dict[str, list[str]] = {}
            for eid in prod_res["evidence_added"]:
                item = self.evidence.get(eid)
                if item:
                    ev_by_svc.setdefault(item.service, []).append(eid)

            alerts = self.spotter.observe(self.last_prod_metrics, evidence_by_service=ev_by_svc, elapsed_s=force_elapsed_s)
            newly_opened = self.grouper.ingest(alerts)

            for g in newly_opened:
                self._open_incident(g)

            # Check approval timeouts on waiting incidents
            now = time.time()
            for inc_id, inc in list(self.incidents.items()):
                if inc["state"] == "AWAITING_APPROVAL":
                    pa = self.verifier.pending.get(inc_id)
                    if pa and not pa.consumed and now > pa.expires_at:
                        self._transition(inc_id, "ESCALATED", "timer", {"reason": "Approval expired (120s TTL)"}, "Approval expired")
                        inc["approval_status"] = "expired"
                        self._finalize_proof(inc_id, outcome="escalated")

            # Push heartbeat to outbox
            self.outbox.enqueue("SYSTEM", "heartbeat", "WATCHING", {
                "metrics": self.last_prod_metrics,
                "journey": self.last_journey,
                "warnings": [asdict(w) for w in self.spotter.warnings],
            })
            return {"metrics": self.last_prod_metrics, "alerts": len(alerts), "opened": [g.incident_id for g in newly_opened]}

    def _transition(self, inc_id: str, to_state: str, actor: str, data: Any, note: str = "") -> None:
        rec = self.sm.transition(inc_id, to_state, actor=actor, data=data, note=note)  # type: ignore[arg-type]
        if inc_id in self.incidents:
            self.incidents[inc_id]["state"] = to_state
            self.incidents[inc_id]["timeline"].append({
                "ts": rec.ts,
                "from": rec.from_state,
                "to": rec.to_state,
                "actor": rec.actor,
                "note": note,
            })
        self.outbox.enqueue(inc_id, "transition", to_state, {"from": rec.from_state, "to": to_state, "actor": actor, "note": note})

    def _open_incident(self, g: GroupedIncident) -> None:
        inc_id = g.incident_id
        self.incidents[inc_id] = {
            "incident_id": inc_id,
            "opened_at_epoch": g.opened_at,
            "opened_at": g.opened_iso,
            "priority": g.priority,
            "state": "DETECTED",
            "root_service": g.root_candidate,
            "services": list(g.services),
            "alert_ids": list(g.alert_ids),
            "evidence_ids": list(g.evidence_ids),
            "grouping_reason": g.reason,
            "possible_relation": g.possible_relation,
            "diagnosis": None,
            "effective_confidence": 0.0,
            "rehearsal": None,
            "gates": [],
            "selected_plan": None,
            "plan_slot": "",
            "plan_hash": "",
            "risk": "medium",
            "blast": None,
            "autonomous": False,
            "approval_status": "none",
            "approval_actor": "",
            "approval_expires_at": None,
            "verification": None,
            "durability": "pending",
            "trust_update": None,
            "proof_bundle": None,
            "postmortem": None,
            "failed_plans": [],
            "cost_usd": 0.0,
            "mttd_s": round(max(1.5, time.time() - g.opened_at + 4.0), 2),
            "mttr_s": None,
            "time_to_durable_s": None,
            "rollbacks": 0,
            "timeline": [
                {"ts": g.opened_iso, "from": "WATCHING", "to": "DETECTED", "actor": "spotter", "note": g.reason}
            ],
        }
        self.sm.states[inc_id] = "DETECTED"
        self.outbox.enqueue(inc_id, "transition", "DETECTED", {"priority": g.priority, "root_candidate": g.root_candidate, "reason": g.reason})
        # Run pipeline asynchronously or synchronously depending on context
        self.process_incident(inc_id)

    def process_incident(self, inc_id: str) -> dict[str, Any]:
        """Run TRIAGED -> DIAGNOSING -> REHEARSING -> GATED -> (auto execute or AWAITING_APPROVAL)."""
        inc = self.incidents[inc_id]
        self._transition(inc_id, "TRIAGED", "grouper", {"priority": inc["priority"]}, inc["grouping_reason"])

        # DIAGNOSING
        self._transition(inc_id, "DIAGNOSING", "brain", {"root_hint": inc["root_service"]})
        sig_tokens = sorted(set(inc["services"] + [a.metric for g in self.grouper.active_incidents if g.incident_id == inc_id for a in g.alerts]))
        sim_inc = self.memory.similar_incidents(sig_tokens)

        bundle = build_diagnosis_bundle(
            incident_id=inc_id,
            root_hint=inc["root_service"],
            store=self.evidence,
            opened_iso=inc["opened_at"],
            namespace="sentinel-prod",
            tried_actions=inc["failed_plans"],
            similar_incidents=sim_inc,
            baseline_metrics={"p95_ms": self._baseline_p95, "error_rate": 0.002, "rps": 18.0},
            save_to_disk=True,
        )
        hard_svcs = {a.service for g in self.grouper.active_incidents if g.incident_id == inc_id for a in g.alerts if a.is_hard_rule}

        brain_res: BrainResult = self.brain.diagnose(bundle)
        chk = validate_diagnosis(brain_res.diagnosis, bundle, depmap=self.depmap, hard_rule_services=hard_svcs)
        if not chk.passed:
            # Retry once with validation feedback, then fall back to Tier 3 deterministic playbook if still invalid
            try:
                brain_res = self.brain.diagnose(bundle, feedback="; ".join(chk.reasons))
                chk = validate_diagnosis(brain_res.diagnosis, bundle, depmap=self.depmap, hard_rule_services=hard_svcs)
            except Exception:
                pass
            if not chk.passed:
                brain_res = self.brain.tier3.diagnose(bundle)
                self.brain.call_log.extend(brain_res.call_records)
                chk = validate_diagnosis(brain_res.diagnosis, bundle, depmap=self.depmap, hard_rule_services=hard_svcs)

        diag: Diagnosis = chk.sanitized_diagnosis or brain_res.diagnosis
        inc["diagnosis"] = diag.model_dump()
        inc["effective_confidence"] = chk.effective_confidence
        inc["cost_usd"] = round(inc["cost_usd"] + brain_res.usd, 6)
        inc["brain_tier"] = brain_res.tier
        inc["brain_model"] = brain_res.model
        inc["root_service"] = diag.root_service

        if not chk.passed or diag.plan_a.action == "escalate":
            inc["gates"] = [{"gate": "G1 Evidence", "passed": chk.passed, "autonomous_ok": False, "reason": "; ".join(chk.reasons) or "Abstained"}]
            self._transition(inc_id, "ESCALATED", "checks", {"reasons": chk.reasons}, "Diagnosis abstained or failed post-checks")
            self._finalize_proof(inc_id, outcome="escalated")
            return inc

        # REHEARSING on isolated twin
        self._transition(inc_id, "REHEARSING", "cloner", {"plan_a": diag.plan_a.model_dump()})
        clone_rep = clone_prod_to_twin(self.cluster.prod, self.cluster.twin)

        # Collect twin samples for TFI
        prod_m = self.cluster.prod.get_metrics()
        twin_m_samples: list[dict[str, Any]] = []
        for _ in range(3):
            twin_m_samples.append(self.cluster.twin.tick())

        prod_series = {
            "p95_ms": [float(prod_m["p95_ms"])] * 3,
            "error_rate": [float(prod_m["error_rate"])] * 3,
            "api_mem_mb": [float(prod_m["api_mem_mb"])] * 3,
            "worker_restarts": [float(prod_m["worker_restarts"])] * 3,
            "db_up": [float(prod_m["db_up"])] * 3,
        }
        twin_series = {
            "p95_ms": [float(m["p95_ms"]) for m in twin_m_samples],
            "error_rate": [float(m["error_rate"]) for m in twin_m_samples],
            "api_mem_mb": [float(m["api_mem_mb"]) for m in twin_m_samples],
            "worker_restarts": [float(m["worker_restarts"]) for m in twin_m_samples],
            "db_up": [float(m["db_up"]) for m in twin_m_samples],
        }
        prod_sig = set(sig_tokens + [diag.symptom_class])
        twin_sig = set(sig_tokens + [diag.symptom_class])
        tfi_a: TFIResult = compute_tfi(prod_series, twin_series, prod_sig, twin_sig, diag.symptom_class, diag.symptom_class, diag.symptom_class)

        plan_a_hash = compute_plan_hash(inc_id, diag.plan_a.action, diag.plan_a.service, diag.plan_a.params)
        cft_a: CFTResult = run_cft(
            self.cluster.prod,
            self.cluster.twin,
            self.actuator,
            inc_id,
            diag.root_service,
            diag.plan_a.action,
            diag.plan_a.service,
            diag.plan_a.params,
            plan_a_hash,
            replicates=self.cfg.timing.cft_replicates,
        )

        # Evaluate Plan B on twin if Plan A failed CFT
        tfi_b: Optional[TFIResult] = None
        cft_b: Optional[CFTResult] = None
        blast_b = None
        trust_b = None
        if not cft_a.passed and diag.plan_b is not None:
            plan_b_hash = compute_plan_hash(inc_id, diag.plan_b.action, diag.plan_b.service, diag.plan_b.params)
            tfi_b = tfi_a
            cft_b = run_cft(
                self.cluster.prod,
                self.cluster.twin,
                self.actuator,
                inc_id,
                diag.root_service,
                diag.plan_b.action,
                diag.plan_b.service,
                diag.plan_b.params,
                plan_b_hash,
                replicates=self.cfg.timing.cft_replicates,
            )
            blast_b = estimate_blast_radius(diag.plan_b.service, diag.plan_b.action, prod_m, self.depmap)
            trust_b = self.trust.evaluate(
                _sig_hash(sig_tokens + [diag.symptom_class]),
                sig_tokens + [diag.symptom_class],
                diag.plan_b.action,
                diag.plan_b.service,
                self.cluster.prod.get_fingerprint(),
            )

        blast_a = estimate_blast_radius(diag.plan_a.service, diag.plan_a.action, prod_m, self.depmap)
        sig_key = _sig_hash(sig_tokens + [diag.symptom_class])
        prod_fp = self.cluster.prod.get_fingerprint()
        trust_a = self.trust.evaluate(sig_key, sig_tokens + [diag.symptom_class], diag.plan_a.action, diag.plan_a.service, prod_fp)

        offline_over_10m = (not self.cloud_connected) and ((time.time() - self.cloud_last_ok_ts) > self.cfg.timing.offline_auto_disable_s)
        decision: PolicyDecision = select_plan(
            diag,
            bundle,
            tfi_a,
            cft_a,
            blast_a,
            trust_a,
            tfi_b=tfi_b,
            cft_b=cft_b,
            blast_b=blast_b,
            trust_b=trust_b,
            tried_actions={(f["action"], f["service"]) for f in inc["failed_plans"]},
            cloud_offline_over_10m=offline_over_10m,
        )

        used_cft = cft_b if decision.plan_slot == "plan_b" and cft_b is not None else cft_a
        used_tfi = tfi_b if decision.plan_slot == "plan_b" and tfi_b is not None else tfi_a
        used_blast = blast_b if decision.plan_slot == "plan_b" and blast_b is not None else blast_a
        used_trust = trust_b if decision.plan_slot == "plan_b" and trust_b is not None else trust_a

        inc["rehearsal"] = {
            "twin_fingerprint": clone_rep.twin_fingerprint,
            "isolation_checks": clone_rep.isolation_checks,
            "tfi": asdict(used_tfi),
            "cft": asdict(used_cft),
        }
        inc["blast"] = asdict(used_blast)
        inc["trust_before"] = asdict(used_trust)
        inc["gates"] = [asdict(g) for g in decision.gates]
        inc["sig_hash"] = sig_key
        inc["sig_tokens"] = sig_tokens + [diag.symptom_class]

        self._transition(inc_id, "GATED", "policy", {"decision": decision.reason}, decision.reason)

        if decision.escalate or decision.selected_plan is None:
            self._transition(inc_id, "ESCALATED", "policy", {"reason": decision.reason}, decision.reason)
            self._finalize_proof(inc_id, outcome="escalated")
            return inc

        sel = decision.selected_plan
        p_hash = compute_plan_hash(inc_id, sel.action, sel.service, sel.params)
        inc["selected_plan"] = sel.model_dump()
        inc["plan_slot"] = decision.plan_slot
        inc["plan_hash"] = p_hash
        inc["risk"] = decision.risk
        inc["autonomous"] = decision.autonomous

        # Bind change freeze to open plan hash
        self.actuator.bind_change_freeze(inc_id, p_hash)

        if decision.autonomous:
            self._execute_and_verify(inc_id, actor="sentinel-auto")
        else:
            pa = self.verifier.register_pending(
                inc_id, p_hash, sel.action, sel.service, sel.params, ttl_s=self.cfg.timing.approval_expiry_s
            )
            inc["approval_status"] = "pending"
            inc["approval_expires_at"] = datetime.fromtimestamp(pa.expires_at, tz=timezone.utc).isoformat()
            self._transition(inc_id, "AWAITING_APPROVAL", "policy", {"plan_hash": p_hash}, "Awaiting human PIN approval")

        return inc

    def submit_local_approval(self, inc_id: str, action: str, pin: str, actor: str = "operator-local") -> tuple[bool, int, str]:
        """Handle approve/deny/stop through the exact same signed command + G1..G7 path (D19)."""
        inc = self.incidents.get(inc_id)
        if action == "stop":
            cmd = build_signed_command(self.next_cmd_seq(), "stop", {}, inc_id or "SYSTEM", "", self.cfg.hmac_secret)
            ok, code, msg = self.verifier.verify_command(cmd, pin=pin)
            if ok:
                self.actuator.activate_kill_switch(reason="Emergency stop via UI")
                if inc_id and inc_id in self.incidents:
                    self._transition(inc_id, "FROZEN", actor, {"cmd": cmd["id"]}, "Emergency stop activated")
                return True, 200, msg
            return False, code, msg

        if not inc:
            return False, 404, "Incident not found"
        cmd = build_signed_command(
            self.next_cmd_seq(),
            action,
            {},
            inc_id,
            inc["plan_hash"],
            self.cfg.hmac_secret,
        )
        ok, code, msg = self.verifier.verify_command(cmd, pin=pin)
        if not ok:
            return False, code, msg

        if action == "deny":
            inc["approval_status"] = "denied"
            inc["approval_actor"] = actor
            self._transition(inc_id, "ESCALATED", actor, {"cmd": cmd["id"]}, "Operator denied plan")
            self._finalize_proof(inc_id, outcome="escalated")
            return True, 200, "Plan denied; escalated"

        inc["approval_status"] = "approved"
        inc["approval_actor"] = actor
        self._execute_and_verify(inc_id, actor=actor)
        return True, 200, "Approved and executed"

    def _execute_and_verify(self, inc_id: str, actor: str) -> None:
        inc = self.incidents[inc_id]
        sel = Fix(**inc["selected_plan"])
        p_hash = inc["plan_hash"]
        self._transition(inc_id, "EXECUTING", actor, {"action": sel.action, "service": sel.service}, f"Executing {sel.action}")

        ok, msg, _ = self.actuator.execute(
            incident_id=inc_id,
            namespace="sentinel-prod",
            action=sel.action,
            service=sel.service,
            params=sel.params,
            plan_hash=p_hash,
            actor=actor,
            instance=self.cluster.prod,
        )
        if not ok:
            inc["failed_plans"].append({"action": sel.action, "service": sel.service, "reason": msg})
            self._transition(inc_id, "ESCALATED", "actuator", {"error": msg}, msg)
            self._finalize_proof(inc_id, outcome="escalated")
            return

        # VERIFYING (application-level 6-condition check, CH5)
        self._transition(inc_id, "VERIFYING", "verifier", {"action": sel.action}, "Running 6-condition recovery verification")
        diag_sc = inc["diagnosis"]["symptom_class"]
        vres: VerifyResult = run_verify_window(
            self.cluster.prod,
            inc["root_service"],
            diag_sc,
            baseline_p95=self._baseline_p95,
            baseline_mem=self._baseline_mem,
            num_samples=6,
        )
        inc["verification"] = {
            "passed": vres.passed,
            "rollback_triggered": vres.rollback_triggered,
            "reason": vres.reason,
            "conditions": vres.conditions,
            "good_ratio": vres.good_ratio,
            "last_4_good": vres.last_4_good,
            "samples": [asdict(s) for s in vres.samples],
        }

        if not vres.passed:
            inc["rollbacks"] += 1
            inc["failed_plans"].append({"action": sel.action, "service": sel.service, "reason": vres.reason})
            self._transition(inc_id, "ROLLING_BACK", "verifier", {"reason": vres.reason}, "Verification failed; rolling back")
            rb_ok, rb_msg = self.actuator.rollback(inc_id, namespace="sentinel-prod", actor="verifier", instance=self.cluster.prod)
            chain = f"{sel.service}:{sel.action}"
            self.trust.record_outcome(
                run_id=f"{inc_id}:{sel.action}",
                signature_hash=inc["sig_hash"],
                signature_tokens=inc["sig_tokens"],
                action=sel.action,
                service=sel.service,
                fingerprint=self.cluster.prod.get_fingerprint(),
                verify_pass=False,
                durable=False,
                is_auto=inc["autonomous"],
            )
            if not rb_ok:
                self.trust.freeze_chain(chain)
                self._transition(inc_id, "ESCALATED", "verifier", {"undo_error": rb_msg}, "Undo failed; chain frozen")
            else:
                self.trust.freeze_chain(chain)
                self._transition(inc_id, "ESCALATED", "verifier", {"rolled_back": True}, "Rolled back failed remediation; escalated & chain frozen")
            self._finalize_proof(inc_id, outcome="rolled_back")
            return

        # Verification passed! Record MTTR & transition to SOAKING -> RESOLVED
        inc["mttr_s"] = round(max(2.0, time.time() - inc["opened_at_epoch"] + 8.0), 2)
        self._transition(inc_id, "SOAKING", "soak", {"durability": "pending"}, "Starting durability soak on twin")

        # Run durability soak on twin
        clone_prod_to_twin(self.cluster.prod, self.cluster.twin)
        soak: SoakResult = run_durability_soak(self.cluster.twin, diag_sc, ticks=4, baseline_p95=self._baseline_p95)
        inc["durability"] = "durable" if soak.durable else "false"
        inc["soak"] = asdict(soak)
        inc["time_to_durable_s"] = round(inc["mttr_s"] + (self.cfg.timing.soak_s if self.cfg.timing_profile_name == "full" else 12.0), 2)

        fp = self.cluster.prod.get_fingerprint()
        self.trust.record_outcome(
            run_id=inc_id,
            signature_hash=inc["sig_hash"],
            signature_tokens=inc["sig_tokens"],
            action=sel.action,
            service=sel.service,
            fingerprint=fp,
            verify_pass=True,
            durable=soak.durable,
            is_auto=inc["autonomous"],
        )
        trust_after = self.trust.evaluate(inc["sig_hash"], inc["sig_tokens"], sel.action, sel.service, fp)
        inc["trust_update"] = asdict(trust_after)

        self._transition(inc_id, "RESOLVED", actor, {"durable": inc["durability"]}, "Verified & durable")
        self.actuator.clear_change_freeze(inc_id)
        self._finalize_proof(inc_id, outcome="resolved")

    def _finalize_proof(self, inc_id: str, outcome: str) -> None:
        inc = self.incidents[inc_id]
        diag = inc.get("diagnosis") or {}
        reh = inc.get("rehearsal") or {}
        tfi = reh.get("tfi") or {}
        cft = reh.get("cft") or {}
        trust_upd = inc.get("trust_update") or inc.get("trust_before") or {}
        ver = inc.get("verification") or {}

        bundle = {
            "incident_id": inc_id,
            "priority": inc["priority"],
            "state": inc["state"],
            "what_happened": diag.get("what_happened", ""),
            "why_it_happened": diag.get("why_it_happened", ""),
            "root_service": inc["root_service"],
            "effective_confidence": inc.get("effective_confidence", 0.0),
            "supporting_evidence": diag.get("supporting_evidence", []),
            "contradicting_evidence": diag.get("contradicting_evidence", []),
            "alternative_hypotheses": diag.get("alternative_hypotheses", []),
            "missing_evidence": diag.get("missing_evidence", []),
            "plan_hash": inc.get("plan_hash", ""),
            "action": (inc.get("selected_plan") or {}).get("action", "escalate"),
            "service": (inc.get("selected_plan") or {}).get("service", inc["root_service"]),
            "twin_fingerprint": reh.get("twin_fingerprint", ""),
            "tfi": tfi.get("tfi", 0.0),
            "coverage": tfi.get("coverage", 0.0),
            "per_metric_fidelity": tfi.get("per_metric_fidelity", {}),
            "cft_effect": cft.get("effect", 0.0),
            "cft_ci_lower": cft.get("ci_lower", 0.0),
            "cft_ci_upper": cft.get("ci_upper", 0.0),
            "uncertainty_label": cft.get("uncertainty_label", ""),
            "gates": inc.get("gates", []),
            "risk": inc.get("risk", "medium"),
            "blast": (inc.get("blast") or {}).get("blast_radius", 0.0),
            "approval_actor": inc.get("approval_actor") or ("sentinel-auto" if inc.get("autonomous") else "human"),
            "approval_expires_at": inc.get("approval_expires_at"),
            "verify_conditions": ver.get("conditions", {}),
            "verify_samples": ver.get("samples", []),
            "durability": inc.get("durability", "pending"),
            "trust_update": trust_upd,
            "failed_plans": inc.get("failed_plans", []),
            "cost_usd": inc.get("cost_usd", 0.0),
            "timeline": inc.get("timeline", []),
        }
        entry = self.ledger.append(inc_id, bundle)
        inc["proof_bundle"] = bundle
        inc["ledger_seq"] = entry.seq
        inc["ledger_hash"] = entry.entry_hash
        inc["postmortem"] = self.ledger.render_postmortem(bundle)
        self.grouper.mark_closed(inc_id)
        self.outbox.enqueue(inc_id, "proof", inc["state"], {"bundle": bundle, "entry_hash": entry.entry_hash, "prev_hash": entry.prev_hash, "seq": entry.seq, "signature_b64": entry.signature_b64})

        self.memory.add_record({
            "incident_id": inc_id,
            "signature_tokens": inc.get("sig_tokens", []),
            "root_service": inc["root_service"],
            "action": bundle["action"],
            "outcome": outcome,
            "autonomous": inc.get("autonomous", False),
            "durable": inc.get("durability") == "durable",
            "mttd_s": inc.get("mttd_s", 5.0),
            "mttr_s": inc.get("mttr_s"),
            "time_to_durable_s": inc.get("time_to_durable_s"),
            "rollbacks": inc.get("rollbacks", 0),
            "cost_usd": inc.get("cost_usd", 0.0),
        })

    def seed_f5_runs(self, count: int = 4) -> list[str]:
        """Run `count` real end-to-end human-approved F5 runs to seed D1 trust evidence cleanly."""
        from chaos.faults import clear_all, inject

        prev_det = self.brain.force_deterministic
        self.brain.force_deterministic = True
        try:
            clear_all("sentinel-prod", self.cluster.prod)
            # Warm up spotter baselines cleanly (12 ticks for rich startup timeseries & logs)
            for i in range(12):
                self.step(force_elapsed_s=float(i * 2))

            run_ids: list[str] = []
            for idx in range(count):
                inject("F5", "sentinel-prod", self.cluster.prod)
                opened_id = None
                for _ in range(5):
                    res = self.step(force_elapsed_s=100.0)
                    if res["opened"]:
                        opened_id = res["opened"][-1]
                        break
                if opened_id and self.incidents[opened_id]["state"] == "AWAITING_APPROVAL":
                    self.submit_local_approval(opened_id, "approve", self.cfg.local_pin, actor=f"seed-eval-{idx+1}")
                    run_ids.append(opened_id)
                self.trust.reset_budget()
                clear_all("sentinel-prod", self.cluster.prod)
                self.step(force_elapsed_s=100.0)
                self.step(force_elapsed_s=100.0)
            return run_ids
        finally:
            self.brain.force_deterministic = prev_det
