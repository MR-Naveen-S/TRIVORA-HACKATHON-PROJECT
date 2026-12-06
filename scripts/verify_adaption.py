"""Verify a live call to Adaption AI and save proof.

Usage:
  python scripts/verify_adaption.py                       # bare model (chat/completions)
  python scripts/verify_adaption.py stack/gemma-4-31b-it-1 # stack (responses) -> shows on stack dashboard
Reads ADAPTION_API_KEY, ADAPTION_BASE_URL, SENTINEL_ADAPTION_MODEL, ADAPTION_STACK from .env.
Prints the reply, token usage and latency, and appends a record to
state/adaption_proof.jsonl (key is never written).
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env"
PROOF_FILE = ROOT / "state" / "adaption_proof.jsonl"


def load_env(path: Path) -> None:
    """Tiny .env loader (no extra deps)."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def main() -> int:
    load_env(ENV_FILE)
    key = os.environ.get("ADAPTION_API_KEY", "").strip()
    base = os.environ.get("ADAPTION_BASE_URL", "https://api.prod.adaptionlabs.ai/api/v1").rstrip("/")
    model = os.environ.get("SENTINEL_ADAPTION_MODEL", "gemma-4-31b-it")

    if not key:
        print("FAIL: ADAPTION_API_KEY missing in .env")
        return 1

    stack = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("ADAPTION_STACK", "")).strip()
    system = ("You are an SRE assistant. Reply ONLY with JSON: "
              '{"root_cause": str, "confidence": float 0-1, "action": str}')
    question = ("Service 'checkout' p99 latency jumped from 120ms to 2400ms. "
                "Logs: 'connection pool exhausted (max=10)'. DB CPU normal. Diagnose.")

    if stack:
        # Stack call: Responses API, counted on the stack dashboard.
        if stack.startswith("stack:"):
            stack = "stack/" + stack[len("stack:"):]
        if not stack.startswith("stack/"):
            stack = "stack/" + stack
        model = stack
        url = f"{base}/responses"
        payload = {"model": model, "instructions": system, "input": question}
    else:
        # Bare model call: OpenAI-style chat/completions (what brain.py uses).
        url = f"{base}/chat/completions"
        payload = {
            "model": model,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": question},
            ],
        }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        method="POST",
    )

    print(f"Calling {url}  model={model}")
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            status = r.status
            body = json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        print(f"FAIL: HTTP {e.code}: {e.read().decode()[:400]}")
        return 1
    except Exception as e:  # network, timeout, etc.
        print(f"FAIL: {type(e).__name__}: {e}")
        return 1
    latency_ms = round((time.perf_counter() - t0) * 1000, 1)

    if stack:
        # Pull text out of Responses API output items.
        parts = []
        for item in body.get("output", []):
            if item.get("type") == "message":
                for c in item.get("content", []):
                    if c.get("type") in ("output_text", "text"):
                        parts.append(c.get("text", ""))
        content = (body.get("output_text") or "".join(parts)).strip()
        u = body.get("usage") or {}
        usage = {
            "prompt_tokens": u.get("input_tokens"),
            "completion_tokens": u.get("output_tokens"),
            "total_tokens": u.get("total_tokens"),
            "cost_usd": u.get("cost"),
        }
    else:
        content = body.get("choices", [{}])[0].get("message", {}).get("content", "").strip()
        usage = body.get("usage") or {}

    if content.startswith("```"):
        content = content.strip("`").removeprefix("json").strip()

    # Check the output is valid JSON with the fields we asked for.
    try:
        parsed = json.loads(content)
        json_ok = all(k in parsed for k in ("root_cause", "confidence", "action"))
    except json.JSONDecodeError:
        parsed, json_ok = None, False

    print("-" * 60)
    print(f"HTTP status     : {status}")
    print(f"Response id     : {body.get('id')}")
    print(f"Model (server)  : {body.get('model')}")
    print(f"Latency         : {latency_ms} ms")
    print(f"Prompt tokens   : {usage.get('prompt_tokens')}")
    print(f"Output tokens   : {usage.get('completion_tokens')}")
    print(f"Total tokens    : {usage.get('total_tokens')}")
    if usage.get("cost_usd") is not None:
        print(f"Cost (USD)      : {usage.get('cost_usd')}")
    print(f"JSON schema ok  : {json_ok}")
    print("-" * 60)
    print(json.dumps(parsed, indent=2) if parsed else content)
    print("-" * 60)

    PROOF_FILE.parent.mkdir(parents=True, exist_ok=True)
    rec = {
        "ts_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "endpoint": url,
        "response_id": body.get("id"),
        "model": body.get("model", model),
        "latency_ms": latency_ms,
        "usage": usage,
        "json_ok": json_ok,
        "output": parsed if parsed else content[:500],
    }
    with PROOF_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(rec) + "\n")
    print(f"Saved proof -> {PROOF_FILE.relative_to(ROOT)}")

    ok = status == 200 and json_ok
    print("PASS: Adaption AI call verified" if ok else "WARN: call made, but output check failed")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
