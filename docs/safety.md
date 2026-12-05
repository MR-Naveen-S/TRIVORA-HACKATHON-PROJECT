# Project Sentinel — Safety Model & Invariants (`docs/safety.md`)

## Golden Rules (Enforced by Automated Tests)
1. **The LLM proposes, code decides.** Risk, blast radius, and allowlist validation live in `engine/execute/catalog.py` and `engine/govern/policy.py`.
2. **Fail closed.** Missing signals, TFI `< 0.55`, CFT failure, bad HMAC signature, expired approval (`120s`), or parse error escalate to a human.
3. **Separation of concerns.** The Brain has no credentials; the Executor has no LLM.
4. **Reversibility.** Every low/medium action captures a pre-action snapshot and valid undo; `replay_job` and `restart_db` are high-risk human-only.
5. **Prompt-injection hostility.** All logs, events, and job payloads carry `trusted=False` and are secret-redacted at ingest (`engine/telemetry/redact.py`).
6. **Cloud disconnect safety (D20).** Lost cloud connection is never approval.
7. **Filtering Docker proxy (`execute/dockerproxy/`).** Two listeners (RO GET, RW), explicit path allowlist, rejects `Privileged`, `CapAdd`, host binds outside `state/`, `/exec`, and volume/network deletes.
8. **No ground-truth leak.** `engine/` cannot import `chaos/` (enforced by `tests/test_golden_rules.py`).
9. **Change freeze & emergency stop (D19).** Prod mutations require matching active `plan_hash`. Authenticated `stop` always wins.
