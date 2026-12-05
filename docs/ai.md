# Project Sentinel — AI Implementation & Honest Limits (`docs/ai.md`)

## 1. Role of Generative AI (PDF §5.1)
- **Where AI is used:** Root-cause investigation (`what_happened`, `why_it_happened`), cited evidence linking (`m_`, `l_`, `e_`, `j_`, `q_`), ruled-out / insufficient-evidence alternative hypotheses, candidate remediation planning (`plan_a`, `plan_b`), and plain-language postmortems.
- **Where AI is NEVER used:** Risk classification, blast radius, policy gating (`G1..G7`), command generation, or execution. *The LLM proposes; deterministic code decides.*

## 2. Multi-Tier Brain Architecture
1. **Tier 1A (Live Primary when `ADAPTION_API_KEY` set):** Adaption AI (`gemma-4-31b-it` via `https://api.prod.adaptionlabs.ai/api/v1/chat/completions`), JSON-object constrained `Diagnosis` schema. Measured live on F5 bundle: `5.95 s`, `1,998` prompt / `418` completion tokens (`~$0.00065/call`), all 12 post-checks passed.
2. **Tier 1B (when `ANTHROPIC_API_KEY` set):** Anthropic `claude-opus-5-5` (`effort="low"`), structured JSON schema (`Diagnosis`), isolated beta adapter with `messages.create` fallback, `$0.50/incident` cost cap.
3. **Tier 2:** Local Ollama `qwen2.5-coder:7b` with JSON-schema constraint (`format=Diagnosis.model_json_schema()`).
4. **Tier 3:** Deterministic evidence-bound static playbook (`engine/diagnose/playbook.py`) — inspects only observable `e_`, `q_`, `l_`, `m_`, `j_` items in the sanitized bundle, never hidden fault labels.

## 3. 12 Post-Checks & Math
- **Post-Checks 1–12 (`engine/diagnose/checks.py`):** Evidence existence, `>=2` supporting & `>=1` non-metric ID, catalog allowlist, already-tried guard, instruction firewall, per-action evidence rule, deterministic dependency-path/window relevance (D22), contradiction penalty (`effective_confidence = confidence * (1 - 0.15 * n_contradicting)`), `ruled_out` citation check, leak scan (`F1..F7` forbidden), safe abstention (`escalate`).
- **TFI:** `0.45 * signature_jaccard + 0.35 * shape_similarity + 0.20 * class_match`, plus required-metric reproduction check (CH4).
- **Trust:** `Beta(1, 1)` prior, 30-day exponential decay, 5th-percentile credible lower bound (`>= 0.60` low risk, `>= 0.70` medium risk), `n_eff >= 3` (low) / `5` (medium). *Trust posterior is a policy signal from observed trials, not a reliability guarantee.*

## 4. Honest Limits
- Semantic citation relevance cannot be fully verified by regex/graph rules in code (D22); deterministic path/window checks enforce structural relevance while semantic precision is evaluated in `eval/`.
- In `demo` profile (`1` CFT replicate), CIs are sample-level bootstrap intervals labelled `"limited evidence: 1 run, sample-level CI"`.
