"""Cloudlink command polling helper."""

from __future__ import annotations

from typing import Any
import httpx


def poll_cloud_commands(cloud_url: str, bearer_token: str) -> tuple[bool, list[dict[str, Any]]]:
    """Poll cloud command broker; returns (reachable, commands)."""
    try:
        with httpx.Client(timeout=2.0, trust_env=False) as client:
            r = client.get(
                f"{cloud_url.rstrip('/')}/api/commands",
                headers={"Authorization": f"Bearer {bearer_token}"},
            )
            if r.status_code == 200:
                return True, r.json().get("commands", [])
            return False, []
    except Exception:
        return False, []
