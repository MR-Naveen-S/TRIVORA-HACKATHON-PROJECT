"""Governance gates G1..G7 and deterministic plan A -> plan B selection (CH2, D3)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

from engine.detect.blast import BlastEstimate
from engine.diagnose.checks import CheckResult, validate_diagnosis
from engine.diagnose.schema import Diagnosis, Fix
from engine.execute.catalog import ACTION_CATALOG, get_risk, validate_action
from engine.govern.trust import (
    BLAST_MAX,
    CI_LOWER_GATE,
    N_EFF_MIN,
    POSTERIOR_MEAN_GATE,
    TrustSummary,
)
from engine.rehearse.cft import CFTResult
from engine.rehearse.fidelity import TFIResult


@dataclass
class GateResult:
    gate: str
    passed: bool
    autonomous_ok: bool
    reason: str


@dataclass
class PolicyDecision:
    selected_plan: Optional[Fix]
    plan_slot: str                  # plan_a | plan_b | escalate
    autonomous: bool
    requires_human: bool
    escalate: bool
    risk: str
    gates: list[GateResult] = field(default_factory=list)
    reason: str = ""


def evaluate_plan_gates(
    plan: Fix,
    check_res: CheckResult,
    tfi: Optional[TFIResult],
    cft: Optional[CFTResult],
    blast: BlastEstimate,
    trust: TrustSummary,
    tried_actions: set[tuple[str, str]],
    cloud_offline_over_10m: bool = False,
) -> PolicyDecision:
    """Run G1..G7 in order, failing closed on any missing signal or violated threshold."""
    gates: list[GateResult] = []
    risk = get_risk(plan.action)
    auto_eligible = True

    if plan.action == "escalate":
        gates.append(GateResult("G1 Evidence", True, False, "Abstention escalates to human"))
        return PolicyDecision(
            selected_plan=plan,
            plan_slot="escalate",
            autonomous=False,
            requires_human=True,
            escalate=True,
            risk="high",
            gates=gates,
            reason="Diagnosis abstained and requested human escalation",
        )

    # G1: Evidence & post-checks
    g1_ok = check_res.passed and ((plan.action, plan.service) not in tried_actions)
    g1_reason = "Evidence checks passed" if g1_ok else "; ".join(check_res.reasons or ["Already tried"])
    gates.append(GateResult("G1 Evidence", g1_ok, g1_ok and not check_res.requires_human, g1_reason))
    if not g1_ok:
        return PolicyDecision(None, "escalate", False, True, True, risk, gates, g1_reason)
    if check_res.requires_human:
        auto_eligible = False

    # G2: Catalog allowlist
    g2_ok, g2_msg = validate_action(plan.action, plan.service, plan.params)
    gates.append(GateResult("G2 Catalog", g2_ok, g2_ok, g2_msg))
    if not g2_ok:
        return PolicyDecision(None, "escalate", False, True, True, risk, gates, g2_msg)

    # G3: Risk & reversibility (code only)
    spec = ACTION_CATALOG[plan.action]
    g3_auto = (risk != "high") and spec.reversible
    g3_reason = f"risk={risk}, reversible={spec.reversible}"
    if risk == "high":
        auto_eligible = False
        g3_reason += " -> human only"
    gates.append(GateResult("G3 Risk", True, g3_auto, g3_reason))

    # G4: Twin fidelity (D3 + CH4)
    if tfi is None:
        gates.append(GateResult("G4 Fidelity", False, False, "TFI missing -> fail closed"))
        return PolicyDecision(plan, "escalate", False, True, True, risk, gates, "TFI not computable")
    if not tfi.required_metric_ok:
        auto_eligible = False
        g4_ok = tfi.tfi >= 0.55
        gates.append(GateResult("G4 Fidelity", g4_ok, False, tfi.reason))
        if not g4_ok:
            return PolicyDecision(None, "escalate", False, True, True, risk, gates, tfi.reason)
    elif tfi.tfi < 0.55:
        gates.append(GateResult("G4 Fidelity", False, False, tfi.reason))
        return PolicyDecision(None, "escalate", False, True, True, risk, gates, tfi.reason)
    elif tfi.tfi < 0.70:
        auto_eligible = False
        gates.append(GateResult("G4 Fidelity", True, False, tfi.reason))
    elif tfi.tfi < 0.80 and risk == "medium":
        auto_eligible = False
        gates.append(GateResult("G4 Fidelity", True, False, f"TFI {tfi.tfi:.2f} < 0.80 for medium risk"))
    else:
        gates.append(GateResult("G4 Fidelity", True, True, tfi.reason))

    # G5: Counterfactual twin test (CH4)
    if cft is None:
        gates.append(GateResult("G5 Counterfactual", False, False, "CFT missing -> fail closed"))
        return PolicyDecision(None, "escalate", False, True, True, risk, gates, "CFT missing")
    if cft.control_skipped:
        auto_eligible = False
        gates.append(GateResult("G5 Counterfactual", cft.candidate_absolute_health_ok, False, cft.control_skip_reason))
        if not cft.candidate_absolute_health_ok:
            return PolicyDecision(None, "escalate", False, True, True, risk, gates, cft.reason)
    else:
        gates.append(GateResult("G5 Counterfactual", cft.passed, cft.passed, cft.reason))
        if not cft.passed:
            return PolicyDecision(None, "escalate", False, True, True, risk, gates, cft.reason)

    # G6: Trust + Budget + Blast + Offline freeze
    p_gate = POSTERIOR_MEAN_GATE.get(risk)
    ci_gate = CI_LOWER_GATE.get(risk)
    n_min = N_EFF_MIN.get(risk, 999)
    b_max = BLAST_MAX.get(risk, 0.0)

    g6_reasons: list[str] = []
    if p_gate is None or ci_gate is None:
        g6_reasons.append(f"risk={risk} requires human")
    else:
        if trust.posterior_mean < p_gate:
            g6_reasons.append(f"posterior {trust.posterior_mean:.3f} < {p_gate:.2f}")
        if trust.ci_lower_5pct < ci_gate:
            g6_reasons.append(f"ci_lower {trust.ci_lower_5pct:.3f} < {ci_gate:.2f}")
        if trust.n_eff < n_min:
            g6_reasons.append(f"n_eff {trust.n_eff:.1f} < {n_min}")
    if blast.blast_radius > b_max:
        g6_reasons.append(f"blast {blast.blast_radius:.2f} > {b_max:.2f}")
    if trust.budget_hour_remaining <= 0 or trust.budget_day_remaining <= 0:
        g6_reasons.append("auto budget exhausted")
    if trust.frozen:
        g6_reasons.append("dependency chain auto-frozen")
    if cloud_offline_over_10m:
        g6_reasons.append("cloud offline > 10m (D20 auto disabled)")

    g6_auto = len(g6_reasons) == 0
    if not g6_auto:
        auto_eligible = False
    g6_msg = "Auto-heal trust & budget met" if g6_auto else "Human required: " + "; ".join(g6_reasons)
    gates.append(GateResult("G6 Trust & Blast", True, g6_auto, g6_msg))

    # G7: Approval
    g7_msg = "Autonomous execution authorized" if auto_eligible else "Awaiting PIN-bound human approval (120s TTL)"
    gates.append(GateResult("G7 Approval", True, auto_eligible, g7_msg))

    return PolicyDecision(
        selected_plan=plan,
        plan_slot="plan_a",
        autonomous=auto_eligible,
        requires_human=not auto_eligible,
        escalate=False,
        risk=risk,
        gates=gates,
        reason=g7_msg,
    )


def select_plan(
    diag: Diagnosis,
    bundle: dict[str, Any],
    tfi_a: Optional[TFIResult],
    cft_a: Optional[CFTResult],
    blast_a: BlastEstimate,
    trust_a: TrustSummary,
    tfi_b: Optional[TFIResult] = None,
    cft_b: Optional[CFTResult] = None,
    blast_b: Optional[BlastEstimate] = None,
    trust_b: Optional[TrustSummary] = None,
    tried_actions: Optional[set[tuple[str, str]]] = None,
    cloud_offline_over_10m: bool = False,
) -> PolicyDecision:
    """CH2 deterministic plan selection: test plan A through G1..G7, else plan B, else escalate."""
    tried = tried_actions or set()
    chk_a = validate_diagnosis(diag, bundle)
    dec_a = evaluate_plan_gates(
        diag.plan_a,
        chk_a,
        tfi_a,
        cft_a,
        blast_a,
        trust_a,
        tried,
        cloud_offline_over_10m=cloud_offline_over_10m,
    )
    if dec_a.selected_plan is not None and not dec_a.escalate:
        return dec_a

    if diag.plan_b is not None and blast_b is not None and trust_b is not None:
        diag_b = diag.model_copy(update={"plan_a": diag.plan_b, "plan_b": None})
        chk_b = validate_diagnosis(diag_b, bundle)
        dec_b = evaluate_plan_gates(
            diag.plan_b,
            chk_b,
            tfi_b,
            cft_b,
            blast_b,
            trust_b,
            tried,
            cloud_offline_over_10m=cloud_offline_over_10m,
        )
        if dec_b.selected_plan is not None and not dec_b.escalate:
            dec_b.plan_slot = "plan_b"
            return dec_b

    return PolicyDecision(
        selected_plan=None,
        plan_slot="escalate",
        autonomous=False,
        requires_human=True,
        escalate=True,
        risk="high",
        gates=dec_a.gates,
        reason=f"Neither plan A nor plan B passed gates: {dec_a.reason}",
    )
