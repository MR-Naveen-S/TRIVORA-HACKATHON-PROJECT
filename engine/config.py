"""Central configuration for Project Sentinel (timing profiles, paths, endpoints, secrets)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal
from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")
STATE_DIR = Path(os.environ.get("STATE_DIR", ROOT_DIR / "state"))
EVAL_BUNDLES_DIR = ROOT_DIR / "eval" / "bundles"
EVAL_RESULTS_DIR = ROOT_DIR / "eval" / "results"
DOCS_DIR = ROOT_DIR / "docs"
DB_PATH = Path(os.environ.get("SENTINEL_DB_PATH", STATE_DIR / "sentinel.db"))


@dataclass(frozen=True)
class TimingProfile:
    name: Literal["demo", "full"]
    sample_interval_s: float
    warmup_s: float
    twin_reproduce_s: float
    cft_warm_s: float
    cft_pre_s: float
    cft_post_s: float
    cft_replicates: int
    verify_window_s: float
    verify_sample_interval_s: float
    soak_s: float
    approval_expiry_s: float = 120.0
    offline_auto_disable_s: float = 600.0
    edge_offline_threshold_s: float = 15.0


TIMING_PROFILES: dict[str, TimingProfile] = {
    "demo": TimingProfile(
        name="demo",
        sample_interval_s=2.0,
        warmup_s=8.0,          # shortened for live interactive demo; 60s in full
        twin_reproduce_s=10.0,
        cft_warm_s=5.0,
        cft_pre_s=10.0,
        cft_post_s=15.0,
        cft_replicates=1,
        verify_window_s=30.0,
        verify_sample_interval_s=5.0,
        soak_s=30.0,
    ),
    "full": TimingProfile(
        name="full",
        sample_interval_s=2.0,
        warmup_s=60.0,
        twin_reproduce_s=20.0,
        cft_warm_s=10.0,
        cft_pre_s=10.0,
        cft_post_s=30.0,
        cft_replicates=2,
        verify_window_s=60.0,
        verify_sample_interval_s=5.0,
        soak_s=60.0,
    ),
}


@dataclass
class SentinelConfig:
    mode: Literal["local", "cloud"] = field(
        default_factory=lambda: os.environ.get("SENTINEL_MODE", "local")  # type: ignore[arg-type]
    )
    timing_profile_name: str = field(
        default_factory=lambda: os.environ.get("SENTINEL_TIMING_PROFILE", "demo")
    )
    local_pin: str = field(default_factory=lambda: os.environ.get("SENTINEL_LOCAL_PIN", "2026"))
    hmac_secret: str = field(
        default_factory=lambda: os.environ.get(
            "SENTINEL_HMAC_SECRET", "sentinel-dev-hmac-secret-not-for-prod"
        )
    )
    cloud_token: str = field(
        default_factory=lambda: os.environ.get("SENTINEL_CLOUD_TOKEN", "sentinel-dev-bearer-token")
    )
    cloud_url: str = field(
        default_factory=lambda: os.environ.get("SENTINEL_CLOUD_URL", "http://localhost:8081")
    )
    local_port: int = field(default_factory=lambda: int(os.environ.get("SENTINEL_LOCAL_PORT", "8080")))
    cloud_port: int = field(default_factory=lambda: int(os.environ.get("SENTINEL_CLOUD_PORT", "8081")))
    adaption_base_url: str = field(
        default_factory=lambda: os.environ.get("ADAPTION_BASE_URL", "https://api.prod.adaptionlabs.ai/api/v1")
    )
    adaption_model: str = field(
        default_factory=lambda: os.environ.get("SENTINEL_ADAPTION_MODEL", "gemma-4-31b-it")
    )
    anthropic_model: str = field(
        default_factory=lambda: os.environ.get("SENTINEL_ANTHROPIC_MODEL", "claude-opus-5-5")
    )
    anthropic_effort: str = field(
        default_factory=lambda: os.environ.get("SENTINEL_ANTHROPIC_EFFORT", "low")
    )
    ollama_base_url: str = field(
        default_factory=lambda: os.environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    )
    ollama_model: str = field(
        default_factory=lambda: os.environ.get("SENTINEL_OLLAMA_MODEL", "qwen2.5-coder:7b")
    )
    incident_cost_cap_usd: float = field(
        default_factory=lambda: float(os.environ.get("SENTINEL_INCIDENT_COST_CAP_USD", "0.50"))
    )
    policy_version: str = "v2.0"

    @property
    def timing(self) -> TimingProfile:
        return TIMING_PROFILES.get(self.timing_profile_name, TIMING_PROFILES["demo"])


def get_config() -> SentinelConfig:
    return SentinelConfig()
