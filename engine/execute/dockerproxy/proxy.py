"""Filtering Docker Engine API proxy (CH7 / D15).

Exposes two HTTP listeners:
  - Read-only (GET/HEAD only) for telemetry & cloner inspection
  - Read-write for ComposeActuator & Cloner
Enforces explicit method+path allowlist, compose project scope (sentinel-prod / sentinel-twin),
service scope, and inspects containers/create JSON to block Privileged, CapAdd, host binds
outside state/, /exec, and volume/network deletes.
"""

from __future__ import annotations

import json
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import urlparse

import httpx

ALLOWED_PROJECTS = frozenset({"sentinel-prod", "sentinel-twin"})
ALLOWED_SERVICES = frozenset({"gateway", "api", "db", "worker", "loadgen"})

# Explicit method + regex path allowlist (never a wildcard)
RO_PATH_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"^(/v\d+\.\d+)?/_ping$"),
    re.compile(r"^(/v\d+\.\d+)?/version$"),
    re.compile(r"^(/v\d+\.\d+)?/info$"),
    re.compile(r"^(/v\d+\.\d+)?/containers/json$"),
    re.compile(r"^(/v\d+\.\d+)?/containers/[A-Za-z0-9_.\-]+/json$"),
    re.compile(r"^(/v\d+\.\d+)?/containers/[A-Za-z0-9_.\-]+/logs$"),
    re.compile(r"^(/v\d+\.\d+)?/containers/[A-Za-z0-9_.\-]+/stats$"),
    re.compile(r"^(/v\d+\.\d+)?/networks$"),
    re.compile(r"^(/v\d+\.\d+)?/networks/[A-Za-z0-9_.\-]+$"),
    re.compile(r"^(/v\d+\.\d+)?/volumes$"),
]

RW_PATH_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("POST", re.compile(r"^(/v\d+\.\d+)?/containers/create$")),
    ("POST", re.compile(r"^(/v\d+\.\d+)?/containers/[A-Za-z0-9_.\-]+/start$")),
    ("POST", re.compile(r"^(/v\d+\.\d+)?/containers/[A-Za-z0-9_.\-]+/stop$")),
    ("POST", re.compile(r"^(/v\d+\.\d+)?/containers/[A-Za-z0-9_.\-]+/restart$")),
    ("DELETE", re.compile(r"^(/v\d+\.\d+)?/containers/[A-Za-z0-9_.\-]+$")),
    ("POST", re.compile(r"^(/v\d+\.\d+)?/networks/create$")),
]


def _extract_container_id(path: str) -> Optional[str]:
    m = re.match(r"^(?:/v\d+\.\d+)?/containers/([A-Za-z0-9_.\-]+)(?:/|$)", path)
    if not m:
        return None
    cid = m.group(1)
    if cid in ("json", "create", "prune"):
        return None
    return cid


def check_container_scope(labels: dict[str, str], name: str = "") -> tuple[bool, str]:
    proj = labels.get("com.docker.compose.project", "")
    svc = labels.get("com.docker.compose.service", "")
    if proj not in ALLOWED_PROJECTS:
        return False, f"Compose project '{proj}' not in {sorted(ALLOWED_PROJECTS)}"
    if svc and svc not in ALLOWED_SERVICES:
        return False, f"Service '{svc}' not in {sorted(ALLOWED_SERVICES)}"
    if name and not any(name.lstrip("/").startswith(p) for p in ALLOWED_PROJECTS):
        return False, f"Container name '{name}' outside allowed projects"
    return True, "ok"


def validate_create_body(body: dict[str, Any], allowed_state_dir: str = "state") -> tuple[bool, str]:
    labels = body.get("Labels") or {}
    ok, msg = check_container_scope(labels)
    if not ok:
        return False, msg

    host_cfg = body.get("HostConfig") or {}
    if host_cfg.get("Privileged"):
        return False, "Privileged container creation is denied"
    if host_cfg.get("CapAdd"):
        return False, "CapAdd is denied"
    for bind in host_cfg.get("Binds") or []:
        host_path = str(bind).split(":", 1)[0].replace("\\", "/")
        if allowed_state_dir not in host_path:
            return False, f"Host bind '{host_path}' outside allowed '{allowed_state_dir}/' directory"
    for mount in host_cfg.get("Mounts") or []:
        if mount.get("Type") == "bind":
            src = str(mount.get("Source", "")).replace("\\", "/")
            if allowed_state_dir not in src:
                return False, f"Mount source '{src}' outside allowed '{allowed_state_dir}/' directory"
    return True, "ok"


def evaluate_request(
    method: str,
    raw_path: str,
    body_bytes: bytes,
    read_only: bool,
    inspect_labels_fn: Callable[[str], Optional[dict[str, str]]],
    allowed_state_dir: str = "state",
) -> tuple[bool, int, str]:
    """Evaluate whether a Docker Engine API call is permitted."""
    parsed = urlparse(raw_path)
    path = parsed.path

    # Explicit deny for /exec, /swarm, /secrets, /configs, network/volume delete
    if "/exec" in path:
        return False, 403, "Docker /exec is strictly denied by proxy policy"
    if method == "DELETE" and ("/volumes" in path or "/networks" in path):
        return False, 403, "Volume and network deletion is denied by proxy policy"

    if read_only and method not in ("GET", "HEAD"):
        return False, 403, f"Method {method} denied on read-only listener"

    is_ro_match = method in ("GET", "HEAD") and any(p.match(path) for p in RO_PATH_PATTERNS)
    is_rw_match = (not read_only) and any(m == method and p.match(path) for m, p in RW_PATH_PATTERNS)
    if not (is_ro_match or is_rw_match):
        return False, 403, f"Path {method} {path} is not in allowlist"

    if path.endswith("/containers/create") and method == "POST":
        try:
            body = json.loads(body_bytes.decode("utf-8") or "{}")
        except json.JSONDecodeError:
            return False, 400, "Invalid JSON body"
        ok, reason = validate_create_body(body, allowed_state_dir=allowed_state_dir)
        return (True, 200, "ok") if ok else (False, 403, reason)

    if path.endswith("/networks/create") and method == "POST":
        try:
            body = json.loads(body_bytes.decode("utf-8") or "{}")
        except json.JSONDecodeError:
            return False, 400, "Invalid JSON body"
        proj = (body.get("Labels") or {}).get("com.docker.compose.project", "")
        if proj not in ALLOWED_PROJECTS:
            return False, 403, f"Network project '{proj}' not allowed"
        return True, 200, "ok"

    cid = _extract_container_id(path)
    if cid:
        labels = inspect_labels_fn(cid)
        if labels is None:
            return False, 403, f"Container '{cid}' not found or unlabelled"
        ok, reason = check_container_scope(labels)
        if not ok:
            return False, 403, reason

    return True, 200, "ok"


class DockerFilterProxy:
    """Runs read-only and read-write filtering HTTP proxies forwarding to an upstream URL or socket."""

    def __init__(
        self,
        upstream_url: str,
        ro_port: int = 0,
        rw_port: int = 0,
        allowed_state_dir: str = "state",
    ) -> None:
        self.upstream_url = upstream_url.rstrip("/")
        self.allowed_state_dir = allowed_state_dir
        self._client = httpx.Client(timeout=10.0, trust_env=False)
        self.ro_server = self._make_server(ro_port, read_only=True)
        self.rw_server = self._make_server(rw_port, read_only=False)
        self.ro_port = self.ro_server.server_address[1]
        self.rw_port = self.rw_server.server_address[1]
        self._threads: list[threading.Thread] = []

    def _inspect_labels(self, cid: str) -> Optional[dict[str, str]]:
        try:
            r = self._client.get(f"{self.upstream_url}/containers/{cid}/json")
            if r.status_code != 200:
                return None
            data = r.json()
            return (data.get("Config") or {}).get("Labels") or {}
        except Exception:
            return None

    def _make_server(self, port: int, read_only: bool) -> ThreadingHTTPServer:
        proxy = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                return

            def _handle(self) -> None:
                length = int(self.headers.get("Content-Length", "0") or "0")
                body = self.rfile.read(length) if length > 0 else b""
                allowed, code, reason = evaluate_request(
                    self.command,
                    self.path,
                    body,
                    read_only=read_only,
                    inspect_labels_fn=proxy._inspect_labels,
                    allowed_state_dir=proxy.allowed_state_dir,
                )
                if not allowed:
                    payload = json.dumps({"error": reason}).encode("utf-8")
                    self.send_response(code)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return

                resp = proxy._client.request(
                    self.command,
                    f"{proxy.upstream_url}{self.path}",
                    content=body if body else None,
                    headers={"Content-Type": self.headers.get("Content-Type", "application/json")},
                )
                self.send_response(resp.status_code)
                self.send_header("Content-Type", resp.headers.get("Content-Type", "application/json"))
                self.send_header("Content-Length", str(len(resp.content)))
                self.end_headers()
                self.wfile.write(resp.content)

            def do_GET(self) -> None:
                self._handle()

            def do_HEAD(self) -> None:
                self._handle()

            def do_POST(self) -> None:
                self._handle()

            def do_DELETE(self) -> None:
                self._handle()

            def do_PUT(self) -> None:
                self._handle()

        return ThreadingHTTPServer(("127.0.0.1", port), Handler)

    def start(self) -> None:
        for srv in (self.ro_server, self.rw_server):
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            self._threads.append(t)

    def stop(self) -> None:
        self.ro_server.shutdown()
        self.rw_server.shutdown()
        self.ro_server.server_close()
        self.rw_server.server_close()
        self._client.close()
