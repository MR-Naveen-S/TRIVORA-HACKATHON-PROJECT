"""Secret & PII redaction at ingest (Golden Rule 5 & 10)."""

from __future__ import annotations

import re
from typing import Any

REDACTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("adaption_key", re.compile(r"pt_live_[A-Za-z0-9\-_]{10,}")),
    ("anthropic_key", re.compile(r"sk-ant-[A-Za-z0-9\-_]{8,}")),
    ("openai_key", re.compile(r"sk-[A-Za-z0-9]{16,}")),
    ("bearer_token", re.compile(r"(?i)Bearer\s+[A-Za-z0-9\-\._~\+\/]+=*")),
    ("jwt", re.compile(r"eyJ[A-Za-z0-9\-_]+\.eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+")),
    ("dsn_secret", re.compile(r"([a-zA-Z0-9+]+://[^:\s]+:)([^@\s]+)(@[^\s]+)")),
    ("kv_secret", re.compile(r"(?i)\b(password|passwd|secret|api_key|token|auth_token|pin)\s*[:=]\s*(['\"]?)([^\s'\",;]+)\2")),
]


def redact_text(text: str) -> tuple[str, list[str]]:
    """Redact sensitive values from text and return (cleaned_text, list_of_redacted_kinds)."""
    if not text:
        return text, []
    found: list[str] = []
    out = text
    for kind, pattern in REDACTION_PATTERNS:
        if kind == "dsn_secret":
            if pattern.search(out):
                found.append(kind)
                out = pattern.sub(r"\1[REDACTED]\3", out)
        elif kind == "kv_secret":
            if pattern.search(out):
                found.append(kind)
                out = pattern.sub(r"\1=[REDACTED]", out)
        else:
            if pattern.search(out):
                found.append(kind)
                out = pattern.sub(f"[REDACTED:{kind}]", out)
    return out, sorted(set(found))


def redact_payload(obj: Any) -> tuple[Any, list[str]]:
    """Recursively redact strings in dicts/lists at ingest."""
    all_kinds: set[str] = set()
    if isinstance(obj, str):
        cleaned, kinds = redact_text(obj)
        return cleaned, kinds
    if isinstance(obj, dict):
        res: dict[str, Any] = {}
        for k, v in obj.items():
            lk = str(k).lower()
            if any(s in lk for s in ("password", "secret", "token", "api_key", "pin")) and isinstance(v, str):
                res[k] = "[REDACTED]"
                all_kinds.add(f"field:{lk}")
            else:
                cleaned_v, kinds = redact_payload(v)
                res[k] = cleaned_v
                all_kinds.update(kinds)
        return res, sorted(all_kinds)
    if isinstance(obj, list):
        out_list = []
        for item in obj:
            cleaned_i, kinds = redact_payload(item)
            out_list.append(cleaned_i)
            all_kinds.update(kinds)
        return out_list, sorted(all_kinds)
    return obj, []
