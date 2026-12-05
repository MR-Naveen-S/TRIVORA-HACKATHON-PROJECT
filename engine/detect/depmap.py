"""Service dependency map and root-cause candidate inference."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field


DEFAULT_EDGES: list[tuple[str, str]] = [
    ("gateway", "api"),
    ("api", "db"),
    ("worker", "db"),
]


@dataclass
class DependencyMap:
    """Directed service dependency graph: edge (u, v) means u depends on v."""

    edges: list[tuple[str, str]] = field(default_factory=lambda: list(DEFAULT_EDGES))
    services: tuple[str, ...] = ("gateway", "api", "db", "worker")

    def upstream_of(self, service: str) -> list[str]:
        """Return direct dependencies (services that `service` calls)."""
        return [v for u, v in self.edges if u == service]

    def downstream_of(self, service: str) -> list[str]:
        """Return direct consumers (services that call `service`)."""
        return [u for u, v in self.edges if v == service]

    def has_directed_path(self, src: str, dst: str) -> bool:
        """True if src depends on dst directly or transitively."""
        if src == dst:
            return True
        q = deque([src])
        seen = {src}
        while q:
            cur = q.popleft()
            for nxt in self.upstream_of(cur):
                if nxt == dst:
                    return True
                if nxt not in seen:
                    seen.add(nxt)
                    q.append(nxt)
        return False

    def is_upstream_or_downstream(self, a: str, b: str) -> bool:
        return self.has_directed_path(a, b) or self.has_directed_path(b, a)

    def shared_dependencies(self, a: str, b: str) -> list[str]:
        """Services that both a and b depend on."""
        ups_a = set(self.all_upstreams(a))
        ups_b = set(self.all_upstreams(b))
        return sorted(ups_a & ups_b)

    def all_upstreams(self, service: str) -> list[str]:
        q = deque(self.upstream_of(service))
        seen: set[str] = set()
        while q:
            cur = q.popleft()
            if cur not in seen:
                seen.add(cur)
                q.extend(self.upstream_of(cur))
        return sorted(seen)

    def all_affected_from_root(self, root: str) -> tuple[list[str], list[str]]:
        """Return (directly_affected_consumers, indirectly_affected_consumers)."""
        direct = self.downstream_of(root)
        indirect: list[str] = []
        for d in direct:
            for ind in self.downstream_of(d):
                if ind != root and ind not in direct and ind not in indirect:
                    indirect.append(ind)
        return direct, indirect

    def is_on_dependency_path(self, svc: str, root: str) -> bool:
        return svc == root or self.has_directed_path(svc, root) or self.has_directed_path(root, svc)

    def root_hint(self, anomalous_services: set[str]) -> str:
        """Pick deepest anomalous upstream dependency as root-cause candidate."""
        if not anomalous_services:
            return "api"
        # Prefer service with no anomalous upstream dependencies
        for svc in ("db", "worker", "api", "gateway"):
            if svc in anomalous_services:
                ups = set(self.all_upstreams(svc))
                if not (ups & anomalous_services):
                    return svc
        return sorted(anomalous_services)[0]

    def remove_edge(self, u: str, v: str) -> None:
        self.edges = [e for e in self.edges if e != (u, v)]
