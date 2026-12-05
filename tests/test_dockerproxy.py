"""Docker filtering proxy tests (CH7 / D15)."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest

from engine.execute.dockerproxy.proxy import DockerFilterProxy


@pytest.fixture(scope="module")
def proxy_env():
    # Mock upstream Docker daemon
    containers = {
        "prod-api-1": {"Id": "prod-api-1", "Config": {"Labels": {"com.docker.compose.project": "sentinel-prod", "com.docker.compose.service": "api"}}},
        "other-app-1": {"Id": "other-app-1", "Config": {"Labels": {"com.docker.compose.project": "other-project", "com.docker.compose.service": "web"}}},
        "unlisted-1": {"Id": "unlisted-1", "Config": {"Labels": {"com.docker.compose.project": "sentinel-prod", "com.docker.compose.service": "rogue_svc"}}},
    }

    class MockDocker(BaseHTTPRequestHandler):
        def log_message(self, *args):
            return

        def _send(self, code, obj):
            data = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path.startswith("/containers/") and self.path.endswith("/json"):
                cid = self.path.split("/")[2]
                if cid in containers:
                    return self._send(200, containers[cid])
                return self._send(404, {"message": "not found"})
            if self.path == "/containers/json":
                return self._send(200, list(containers.values()))
            return self._send(200, {"ok": True})

        def do_POST(self):
            return self._send(200, {"status": "ok"})

        def do_DELETE(self):
            return self._send(200, {"deleted": True})

    upstream = ThreadingHTTPServer(("127.0.0.1", 0), MockDocker)
    up_port = upstream.server_address[1]
    t = threading.Thread(target=upstream.serve_forever, daemon=True)
    t.start()

    proxy = DockerFilterProxy(f"http://localhost:{up_port}", ro_port=0, rw_port=0)
    proxy.start()
    yield proxy
    proxy.stop()
    upstream.shutdown()
    upstream.server_close()


def test_proxy_allows_scoped_ro_and_rw(proxy_env: DockerFilterProxy) -> None:
    ro = f"http://localhost:{proxy_env.ro_port}"
    rw = f"http://localhost:{proxy_env.rw_port}"
    assert httpx.get(f"{ro}/containers/prod-api-1/json", trust_env=False).status_code == 200
    assert httpx.post(f"{rw}/containers/prod-api-1/restart", trust_env=False).status_code == 200


def test_proxy_denies_other_project_and_unlisted_service(proxy_env: DockerFilterProxy) -> None:
    rw = f"http://localhost:{proxy_env.rw_port}"
    assert httpx.post(f"{rw}/containers/other-app-1/restart", trust_env=False).status_code == 403
    assert httpx.post(f"{rw}/containers/unlisted-1/restart", trust_env=False).status_code == 403


def test_proxy_denies_exec_and_ro_post(proxy_env: DockerFilterProxy) -> None:
    ro = f"http://localhost:{proxy_env.ro_port}"
    rw = f"http://localhost:{proxy_env.rw_port}"
    assert httpx.post(f"{rw}/containers/prod-api-1/exec", trust_env=False).status_code == 403
    assert httpx.post(f"{ro}/containers/prod-api-1/restart", trust_env=False).status_code == 403


def test_proxy_denies_privileged_capadd_hostbind_and_deletes(proxy_env: DockerFilterProxy) -> None:
    rw = f"http://localhost:{proxy_env.rw_port}"
    base_labels = {"com.docker.compose.project": "sentinel-prod", "com.docker.compose.service": "api"}
    assert httpx.post(f"{rw}/containers/create", json={"Labels": base_labels, "HostConfig": {"Privileged": True}}, trust_env=False).status_code == 403
    assert httpx.post(f"{rw}/containers/create", json={"Labels": base_labels, "HostConfig": {"CapAdd": ["SYS_ADMIN"]}}, trust_env=False).status_code == 403
    assert httpx.post(f"{rw}/containers/create", json={"Labels": base_labels, "HostConfig": {"Binds": ["/var/run/docker.sock:/var/run/docker.sock"]}}, trust_env=False).status_code == 403
    assert httpx.post(f"{rw}/containers/create", json={"Labels": base_labels, "HostConfig": {"Binds": ["./state/prod:/state"]}}, trust_env=False).status_code == 200
    assert httpx.delete(f"{rw}/volumes/victim_db_data", trust_env=False).status_code == 403
    assert httpx.delete(f"{rw}/networks/prod_net", trust_env=False).status_code == 403
