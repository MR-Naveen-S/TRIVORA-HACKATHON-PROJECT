"""Frozen diagnosis schemas (Plan §4.4 + CH1 additions)."""

from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator


class Fix(BaseModel):
    """Proposed remediation action; parameters are validated against the allowlisted catalog."""

    action: str = Field(..., description="Catalog action name or 'escalate'")
    service: str = Field(..., description="Target service in dependency graph (gateway, api, db, worker)")
    params: dict[str, Any] = Field(default_factory=dict, description="Catalog-validated action parameters")
    rationale: str = Field(default="", description="Why this action addresses the root cause")


class AlternativeHypothesis(BaseModel):
    """Alternative root-cause hypothesis with explicit status and cited evidence."""

    cause: str
    status: Literal["ruled_out", "unknown", "insufficient_evidence"]
    evidence_ids: list[str] = Field(default_factory=list)


class Diagnosis(BaseModel):
    """Structured LLM/playbook diagnosis output (Plan §4.4).

    Note: blast_radius_guess is informational only and never trusted by policy gates.
    effective_confidence is computed in code after contradiction checks.
    """

    what_happened: str
    why_it_happened: str
    root_service: str
    symptom_class: str
    confidence: float = Field(..., ge=0.0, le=1.0)
    blast_radius_guess: float = Field(default=0.5, ge=0.0, le=1.0)
    supporting_evidence: list[str] = Field(default_factory=list)
    contradicting_evidence: list[str] = Field(default_factory=list)
    alternative_hypotheses: list[AlternativeHypothesis] = Field(default_factory=list)
    missing_evidence: list[str] = Field(default_factory=list)
    plan_a: Fix
    plan_b: Optional[Fix] = None

    @field_validator("supporting_evidence", "contradicting_evidence", "missing_evidence", mode="before")
    @classmethod
    def _ensure_list(cls, v: Any) -> list[str]:
        if v is None:
            return []
        return list(v)
