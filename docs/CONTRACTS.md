# Project Sentinel — Frozen Contracts (Phase 0)

These contracts follow `IMPLEMENTATION-PLAN.md` (Revision 2) §4 and Decision D25.

## 1. Evidence IDs (D8)
- `m_<id>`: metric sample
- `l_<id>`: log line
- `e_<id>`: event / state change (config diff, env diff, image tag, index list, container status, replica count)
- `j_<id>`: journey run (`login -> order -> read`)
- `q_<id>`: queue job row

Every evidence item is immutable and carries `{id, source, ts, service, trusted: false, data}`.

## 2. Event JSON (Edge -> Cloud)
```json
{
  "seq": 1042,
  "ts": "2026-12-05T10:12:03Z",
  "incident_id": "inc_0042",
  "kind": "transition|metric|proof|heartbeat",
  "state": "REHEARSING",
  "data": {},
  "idempotency_key": "inc_0042:1042"
}
```

## 3. Command JSON (Cloud -> Edge)
```json
{
  "id": "cmd_88",
  "seq": 311,
  "action": "approve|stop|inject",
  "params": {},
  "incident_id": "inc_0042",
  "plan_hash": "sha256:...",
  "issued_at": "2026-12-05T10:12:05Z",
  "expires_at": "2026-12-05T10:14:05Z",
  "nonce": "...",
  "sig": "hmac-sha256"
}
```
Rules: monotonic `seq` per edge, single-use `nonce`, HMAC-SHA256 verification, 120 s expiry, idempotent `id`, `stop` checked first and always wins (D19).

## 4. Diagnosis Schema (`engine/diagnose/schema.py`)
- `Fix`: `{action, service, params, rationale}`
- `AlternativeHypothesis`: `{cause, status in [ruled_out, unknown, insufficient_evidence], evidence_ids}`
- `Diagnosis`: `{what_happened, why_it_happened, root_service, symptom_class, confidence, blast_radius_guess, supporting_evidence, contradicting_evidence, alternative_hypotheses, missing_evidence, plan_a, plan_b}`
- `plan_a.action == "escalate"` is a valid safe abstention.

## 5. Post-Checks 1-12 (`engine/diagnose/checks.py`)
1. Cited IDs exist; >= 2 supporting IDs; >= 1 non-metric (`l_`, `e_`, `j_`, `q_`).
2. Catalog allowlist & parameter validation.
3. `confidence in [0, 1]`, `plan_a != plan_b`, `root_service` in dependency graph.
4. Action not already tried and failed in this incident.
5. Instruction firewall (no shell metacharacters, URLs, or execution directives outside allowlisted names).
6. Per-action evidence rules (`set_flag -> e_`, `rollback_image -> e_`, `set_config -> e_`, `create_index -> e_`, `quarantine_job -> q_`, `scale_api -> m_ z_rps>4`, `start_service -> e_`).
7. Deterministic evidence relevance (dependency path, incident window, fitting kind).
8. Contradiction handling (`effective_confidence = confidence * (1 - 0.15 * len(contradicting_evidence))`).
9. Uncertainty (`ruled_out` requires >= 1 evidence id, else downgraded to `insufficient_evidence`).
10. Grounded explanation (`>= 2` supporting ids).
11. No ground-truth leak scan (rejects `F1..F7` or hidden catalog names).
12. Safe abstention (`plan_a.action == "escalate"` passes checks 2-6).

## 6. Gates G1-G7 & Trust Constants
- G1 Evidence, G2 Catalog, G3 Risk, G4 Fidelity (TFI bands), G5 Counterfactual (CFT), G6 Trust + Budget + Blast, G7 PIN-bound Approval.
- Trust constants live exclusively in `engine/govern/trust.py`.
