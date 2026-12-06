"""Build docs/adaption_usage.md from real brain calls in state/brain_calls.jsonl.

Usage: python scripts/adaption_usage_report.py
Only reports what the app actually logged. Response ids can be matched
against the Adaption dashboard.
"""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOG = ROOT / "state" / "brain_calls.jsonl"
OUT = ROOT / "docs" / "adaption_usage.md"


def main() -> int:
    if not LOG.exists():
        print(f"No log at {LOG}. Run the app or eval with ADAPTION_API_KEY set first.")
        return 1
    rows = [json.loads(l) for l in LOG.read_text(encoding="utf-8").splitlines() if l.strip()]
    ad = [r for r in rows if r.get("tier") == "tier1_adaption"]
    ok = [r for r in ad if r.get("status") == "ok"]

    tiers = Counter(r.get("tier") for r in rows if r.get("status") == "ok")
    tok_in = sum(r.get("input_tokens", 0) for r in ok)
    tok_out = sum(r.get("output_tokens", 0) for r in ok)
    usd = sum(r.get("usd", 0.0) for r in ok)
    avg_ms = round(sum(r.get("latency_ms", 0) for r in ok) / len(ok), 1) if ok else 0
    incidents = sorted({r.get("incident_id") for r in ok})

    lines = [
        "# Adaption AI Usage (from real runs)",
        "",
        f"Source: `state/brain_calls.jsonl`, written by `TieredBrain` in `engine/diagnose/brain.py` on every diagnosis.",
        "",
        "## Summary",
        f"- Adaption calls: **{len(ad)}** ({len(ok)} ok, {len(ad) - len(ok)} failed -> fell back)",
        f"- Incidents diagnosed by Adaption: **{len(incidents)}**",
        f"- Tokens: **{tok_in:,} in / {tok_out:,} out**",
        f"- Est. cost: **${usd:.5f}**  |  Avg latency: **{avg_ms} ms**",
        f"- Share of successful diagnoses by tier: "
        + ", ".join(f"`{t}` {n}" for t, n in tiers.most_common()),
        "",
        "## Adaption calls",
        "| Time (UTC) | Incident | Model | Status | In tok | Out tok | Latency ms | USD | Response id |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for r in ad:
        lines.append(
            f"| {r.get('ts_utc')} | {r.get('incident_id')} | {r.get('model')} | {r.get('status')} | "
            f"{r.get('input_tokens')} | {r.get('output_tokens')} | {r.get('latency_ms')} | "
            f"{r.get('usd', 0):.5f} | `{r.get('response_id') or (r.get('error') or '')[:60]}` |"
        )
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:12]))
    print(f"\nWrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
