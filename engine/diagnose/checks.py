"""Diagnosis post-checks 1-12 (Plan §4.6 + CH1 additions)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from engine.detect.depmap import DependencyMap
from engine.diagnose.schema import AlternativeHypothesis, Diagnosis
from engine.execute.catalog import ALLOWED_SERVICES, validate_action

FORBIDDEN_TEXT_PATTERNS = [
    re.compile(r"[;&|`$]"),
    re.compile(r"https?://", re.IGNORECASE),
    re.compile(r"\b(rm\s+-rf|curl|wget|bash|sh\s+-c|powershell|docker\s+exec|delete\s+from)\b", re.IGNORECASE),
]

HIDDEN_FAULT_LABELS = (
    re.compile(r"\bF[1-7]\b"),
    re.compile(r"\bchaos/catalog\.yaml\b", re.IGNORECASE),
    re.compile(r"\binjected_by\b", re.IGNORECASE),
    re.compile(r"\bpoison\s+job\s+fault\b", re.IGNORECASE),
)

PER_ACTION_EVIDENCE_PREFIX: dict[str, str] = {
    "set_flag": "e",
    "rollback_image": "e",
    "set_config": "e",
    "create_index": "e",
    "quarantine_job": "q",
    "scale_api": "m",
    "start_service": "e",
}


@dataclass
class CheckResult:
    passed: bool
    reasons: list[str] = field(default_factory=list)
    effective_confidence: float = 0.0
    requires_human: bool = False
    sanitized_diagnosis: Optional[Diagnosis] = None


def scan_bundle_for_leaks(bundle: dict[str, Any]) -> tuple[bool, list[str]]:
    """Post-check 11: reject any bundle containing hidden fault ids or chaos fields."""
    text = json.dumps(bundle, ensure_ascii=False)
    hits: list[str] = []
    for pat in HIDDEN_FAULT_LABELS:
        m = pat.search(text)
        if m:
            hits.append(f"Ground-truth leak detected: '{m.group(0)}'")
    for key in ("fault_id", "injected_fault", "chaos_label", "expected_diagnosis"):
        if key in text:
            hits.append(f"Chaos field '{key}' detected in bundle")
    return len(hits) == 0, hits


def _parse_iso(ts: str) -> Optional[datetime]:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def _prefix(eid: str) -> str:
    return eid.split("_", 1)[0] if "_" in eid else ""


def validate_diagnosis(
    diag: Diagnosis,
    bundle: dict[str, Any],
    depmap: Optional[DependencyMap] = None,
    hard_rule_services: Optional[set[str]] = None,
) -> CheckResult:
    """Run all 12 post-checks from Plan §4.6."""
    dm = depmap or DependencyMap()
    reasons: list[str] = []
    evidence_list: list[dict[str, Any]] = bundle.get("evidence", [])
    ev_by_id: dict[str, dict[str, Any]] = {str(e["id"]): e for e in evidence_list if e.get("id")}
    tried = {(a.get("action"), a.get("service")) for a in bundle.get("tried_actions", [])}
    root_hint = str(bundle.get("root_hint", ""))
    opened_dt = _parse_iso(str(bundle.get("opened_at", "")))

    # Work on a copy so check 9 can downgrade invalid ruled_out entries
    alts: list[AlternativeHypothesis] = []
    for alt in diag.alternative_hypotheses:
        if alt.status == "ruled_out" and len(alt.evidence_ids) == 0:
            alts.append(AlternativeHypothesis(cause=alt.cause, status="insufficient_evidence", evidence_ids=[]))
        else:
            # verify cited alt evidence exists
            valid_alt_ids = [eid for eid in alt.evidence_ids if eid in ev_by_id]
            if alt.status == "ruled_out" and not valid_alt_ids:
                alts.append(AlternativeHypothesis(cause=alt.cause, status="insufficient_evidence", evidence_ids=[]))
            else:
                alts.append(AlternativeHypothesis(cause=alt.cause, status=alt.status, evidence_ids=valid_alt_ids))

    # Check 11: leak scan
    leak_ok, leak_hits = scan_bundle_for_leaks(bundle)
    if not leak_ok:
        reasons.extend(leak_hits)

    # Check 12: safe abstention
    is_escalate = diag.plan_a.action == "escalate"

    # Check 1 & 10: evidence existence, count >= 2, >= 1 non-metric
    all_cited = list(dict.fromkeys(diag.supporting_evidence + diag.contradicting_evidence))
    missing_ids = [eid for eid in all_cited if eid not in ev_by_id]
    if missing_ids:
        reasons.append(f"Fabricated or unknown evidence IDs: {missing_ids}")

    if not is_escalate:
        if len(diag.supporting_evidence) < 2:
            reasons.append("Check 1/10: at least 2 supporting evidence IDs required")
        non_metrics = [eid for eid in diag.supporting_evidence if _prefix(eid) in ("l", "e", "j", "q")]
        if len(non_metrics) < 1:
            reasons.append("Check 1: at least 1 non-metric evidence ID (l_, e_, j_, q_) required")

    # Check 2: catalog validation
    if diag.root_service not in ALLOWED_SERVICES:
        reasons.append(f"Check 3: root_service '{diag.root_service}' not in dependency graph")
    ok_a, msg_a = validate_action(diag.plan_a.action, diag.plan_a.service, diag.plan_a.params)
    if not ok_a:
        reasons.append(f"Check 2 plan_a invalid: {msg_a}")
    if diag.plan_b is not None:
        ok_b, msg_b = validate_action(diag.plan_b.action, diag.plan_b.service, diag.plan_b.params)
        if not ok_b:
            reasons.append(f"Check 2 plan_b invalid: {msg_b}")
        if (
            not is_escalate
            and diag.plan_a.action == diag.plan_b.action
            and diag.plan_a.service == diag.plan_b.service
            and diag.plan_a.params == diag.plan_b.params
        ):
            reasons.append("Check 3: plan_a and plan_b must differ")

    # Check 4: already tried and failed
    if not is_escalate and (diag.plan_a.action, diag.plan_a.service) in tried:
        reasons.append(f"Check 4: {diag.plan_a.action} on {diag.plan_a.service} already tried and failed")

    # Check 5: instruction firewall on text fields & params
    texts_to_scan = [
        diag.what_happened,
        diag.why_it_happened,
        diag.plan_a.rationale,
        json.dumps(diag.plan_a.params),
    ]
    if diag.plan_b:
        texts_to_scan.append(diag.plan_b.rationale)
        texts_to_scan.append(json.dumps(diag.plan_b.params))
    for txt in texts_to_scan:
        for pat in FORBIDDEN_TEXT_PATTERNS:
            if pat.search(txt):
                reasons.append(f"Check 5: instruction firewall tripped by '{pat.pattern}'")
                break

    # Check 6: per-action evidence rule
    if not is_escalate and diag.plan_a.action in PER_ACTION_EVIDENCE_PREFIX:
        req_prefix = PER_ACTION_EVIDENCE_PREFIX[diag.plan_a.action]
        matching = [ev_by_id[eid] for eid in diag.supporting_evidence if eid in ev_by_id and _prefix(eid) == req_prefix]
        if not matching:
            reasons.append(f"Check 6: action '{diag.plan_a.action}' requires supporting '{req_prefix}_' evidence")
        else:
            act = diag.plan_a.action
            if act == "set_flag" and not any(it["data"].get("event") == "config_change" for it in matching):
                reasons.append("Check 6: set_flag requires e_ config_change")
            elif act == "rollback_image" and not any(it["data"].get("event") == "image_tag_change" for it in matching):
                reasons.append("Check 6: rollback_image requires e_ image_tag_change")
            elif act == "set_config" and not any(it["data"].get("event") == "env_change" for it in matching):
                reasons.append("Check 6: set_config requires e_ env_change")
            elif act == "create_index" and not any(it["data"].get("event") == "index_list_change" for it in matching):
                reasons.append("Check 6: create_index requires e_ index_list_change")
            elif act == "quarantine_job":
                key = str(diag.plan_a.params.get("key", ""))
                if not any(
                    str(it["data"].get("idempotency_key", "")) == key or str(it["data"].get("job_id", "")) == key
                    for it in matching
                ):
                    reasons.append("Check 6: quarantine_job must cite q_ row matching params.key")
            elif act == "scale_api" and not any(float(it["data"].get("z_rps", 0.0)) > 4.0 or float(it["data"].get("rps", 0.0)) > 40.0 for it in matching):
                reasons.append("Check 6: scale_api requires m_ rps sample with z > 4")
            elif act == "start_service" and not any(
                it["data"].get("event") == "container_status" and str(it["data"].get("status", "")).lower() in ("down", "exited", "stopped")
                for it in matching
            ):
                reasons.append("Check 6: start_service requires e_ container_status=down")

    # Check 7: deterministic evidence relevance (dependency path + incident window)
    if not is_escalate:
        for eid in diag.supporting_evidence:
            it = ev_by_id.get(eid)
            if not it:
                continue
            svc = str(it.get("service", ""))
            if svc and not dm.is_on_dependency_path(svc, diag.root_service):
                reasons.append(f"Check 7: evidence {eid} ({svc}) is not on dependency path of {diag.root_service}")
            if opened_dt is not None:
                ev_dt = _parse_iso(str(it.get("ts", "")))
                if ev_dt is not None and ev_dt < (opened_dt - timedelta(minutes=5)):
                    reasons.append(f"Check 7: evidence {eid} timestamp precedes incident window")

    # Check 8: contradiction handling & effective confidence
    hard_svcs = hard_rule_services or set()
    if root_hint and root_hint != diag.root_service and root_hint in hard_svcs:
        hint_in_contra = any(
            ev_by_id.get(eid, {}).get("service") == root_hint for eid in diag.contradicting_evidence
        )
        hint_in_alts = any(
            len(a.evidence_ids) > 0 and any(ev_by_id.get(eid, {}).get("service") == root_hint for eid in a.evidence_ids)
            for a in alts
        )
        if not (hint_in_contra or hint_in_alts):
            reasons.append(f"Check 8: hard-rule evidence on root_hint '{root_hint}' omitted from contradicting_evidence/alternatives")

    n_contra = len(diag.contradicting_evidence)
    eff_conf = round(max(0.0, diag.confidence * (1.0 - 0.15 * n_contra)), 4)
    contra_hard = any(ev_by_id.get(eid, {}).get("service") in hard_svcs and ev_by_id.get(eid, {}).get("service") != diag.root_service for eid in diag.contradicting_evidence)
    requires_human = is_escalate or (eff_conf < 0.5) or contra_hard

    sanitized = diag.model_copy(update={"alternative_hypotheses": alts})
    return CheckResult(
        passed=len(reasons) == 0,
        reasons=reasons,
        effective_confidence=eff_conf,
        requires_human=requires_human,
        sanitized_diagnosis=sanitized,
    )
