"""Builds rich Datadog-style resource inventory (Containers, Clusters, Pods, Deployments, ReplicaSets, Services, Nodes)
backed by live sentinel-prod / sentinel-twin containers plus scaled fleet workloads matching the reference screenshots.
"""

from __future__ import annotations

import hashlib
import random
from typing import Any


def _ip_for(name: str) -> str:
    h = int(hashlib.md5(name.encode()).hexdigest()[:6], 16)
    return f"10.244.{(h >> 8) % 250}.{(h & 255) % 250 + 2}"


def _pod_status(c: dict[str, Any]) -> str:
    st = str(c.get("status", "running")).lower()
    hl = str(c.get("health", "healthy")).lower()
    if st == "restarting":
        return "CrashLoopBackOff"
    if st in ("exited", "down", "stopped"):
        return "Error"
    if hl == "degraded":
        return "Pending"
    return "Running"


def build_k8s_inventory(
    live_containers: list[dict[str, Any]],
    active_incident: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Generate unified inventory for all 7 resource views + drawer details."""
    pods: list[dict[str, Any]] = []
    containers_out: list[dict[str, Any]] = []

    nodes_catalog = [
        {"name": "sentinel-node-prod-01", "cluster": "sentinel-prod-aks", "zone": "us-central-1a", "cpu_cap": 32, "mem_gb": 128, "kubelet": "v1.31.2"},
        {"name": "sentinel-node-prod-02", "cluster": "sentinel-prod-aks", "zone": "us-central-1b", "cpu_cap": 32, "mem_gb": 128, "kubelet": "v1.31.2"},
        {"name": "sentinel-node-twin-01", "cluster": "sentinel-twin-sandbox", "zone": "us-central-1c", "cpu_cap": 16, "mem_gb": 64, "kubelet": "v1.31.2"},
        {"name": "aks-agentpool-2145-vmss00", "cluster": "demo-11287-aks-northcentralus", "zone": "northcentralus-1", "cpu_cap": 64, "mem_gb": 256, "kubelet": "v1.30.6"},
        {"name": "aks-agentpool-2145-vmss01", "cluster": "demo-11287-aks-northcentralus", "zone": "northcentralus-2", "cpu_cap": 64, "mem_gb": 256, "kubelet": "v1.30.6"},
        {"name": "aks-agentpool-2145-vmss02", "cluster": "demo-11287-aks-northcentralus", "zone": "northcentralus-3", "cpu_cap": 64, "mem_gb": 256, "kubelet": "v1.30.6"},
        {"name": "gke-prod-central-pool-01", "cluster": "demo-11287-us-prod-central", "zone": "us-central1-a", "cpu_cap": 120, "mem_gb": 384, "kubelet": "v1.30.5-gke.502"},
        {"name": "gke-prod-central-pool-02", "cluster": "demo-11287-us-prod-central", "zone": "us-central1-b", "cpu_cap": 120, "mem_gb": 384, "kubelet": "v1.30.5-gke.502"},
        {"name": "gke-prod-east-pool-01", "cluster": "demo-11287-us-prod-east", "zone": "us-east1-b", "cpu_cap": 128, "mem_gb": 384, "kubelet": "v1.30.5-gke.502"},
        {"name": "gke-prod-east-pool-02", "cluster": "demo-11287-us-prod-east", "zone": "us-east1-c", "cpu_cap": 128, "mem_gb": 384, "kubelet": "v1.30.5-gke.502"},
        {"name": "gke-dpn-west-pool-01", "cluster": "demo-dpn-us-west", "zone": "us-west1-a", "cpu_cap": 96, "mem_gb": 512, "kubelet": "v1.30.5-gke.502"},
        {"name": "gke-dpn-west-pool-02", "cluster": "demo-dpn-us-west", "zone": "us-west1-b", "cpu_cap": 96, "mem_gb": 512, "kubelet": "v1.30.5-gke.502"},
        {"name": "events-alerting-node-01", "cluster": "events-alerting-prod", "zone": "us-east-1a", "cpu_cap": 72, "mem_gb": 256, "kubelet": "v1.29.8"},
        {"name": "events-alerting-node-02", "cluster": "events-alerting-prod", "zone": "us-east-1b", "cpu_cap": 72, "mem_gb": 256, "kubelet": "v1.29.8"},
        {"name": "eks-prod-11287-node-01", "cluster": "prod-11287-demo", "zone": "us-west-2a", "cpu_cap": 44, "mem_gb": 192, "kubelet": "v1.30.4-eks-768"},
        {"name": "eks-prod-11287-node-02", "cluster": "prod-11287-demo", "zone": "us-west-2b", "cpu_cap": 44, "mem_gb": 192, "kubelet": "v1.30.4-eks-768"},
        {"name": "gke-us-staging-pool-01", "cluster": "us-staging", "zone": "us-central1-c", "cpu_cap": 120, "mem_gb": 384, "kubelet": "v1.30.5-gke.502"},
        {"name": "gke-us-staging-pool-02", "cluster": "us-staging", "zone": "us-central1-f", "cpu_cap": 120, "mem_gb": 384, "kubelet": "v1.30.5-gke.502"},
    ]

    nodes_by_cluster: dict[str, list[str]] = {}
    for n in nodes_catalog:
        nodes_by_cluster.setdefault(n["cluster"], []).append(n["name"])

    # 1. Map all real live containers (sentinel-prod & sentinel-twin)
    for idx, c in enumerate(live_containers):
        ns = c["namespace"]
        svc = c["service"]
        is_twin = ns == "sentinel-twin"
        cluster = "sentinel-twin-sandbox" if is_twin else "sentinel-prod-aks"
        cl_nodes = nodes_by_cluster.get(cluster, ["sentinel-node-prod-01"])
        node = cl_nodes[idx % len(cl_nodes)]
        p_status = _pod_status(c)
        ready_str = "1 / 1" if p_status == "Running" else "0 / 1"
        age_str = f"{max(1, c.get('uptime_s', 60) // 60)} mins" if c.get("uptime_s", 0) < 3600 else f"{c.get('uptime_s', 3600) // 3600} hours"
        pod_name = f"{c['name']}-69b44dfb55"

        enriched_c = {
            **c,
            "pod_name": pod_name,
            "cluster": cluster,
            "node": node,
            "ip": _ip_for(pod_name),
            "qos": "Burstable" if c.get("tier") != "data" else "Guaranteed",
            "pod_status": p_status,
            "ready": ready_str,
            "age": age_str,
            "tx_kbps": c.get("net_tx_kbps", 32.0),
            "rx_kbps": c.get("net_rx_kbps", 41.0),
            "short_image": f"sentinel-{svc}:{c.get('image_tag', 'v1')}",
            "k8s_labels": {
                "team": "core-sre" if not is_twin else "twin-verify",
                "service": svc,
                "app": f"sentinel-{svc}",
                "tier": c.get("tier", "app"),
                "env": "twin" if is_twin else "prod",
            },
            "processes": [
                {"pid": 1, "user": "app", "cpu": round(c["cpu_pct"] * 0.8, 1), "rss_mb": round(c["mem_mb"] * 0.85, 1), "cmd": f"python -m sentinel_{svc}.main --port 8000"},
                {"pid": 14, "user": "agent", "cpu": round(c["cpu_pct"] * 0.2, 1), "rss_mb": round(c["mem_mb"] * 0.15, 1), "cmd": "otel-collector --config=/etc/otel.yaml"},
            ],
            "network_flows": [
                {"src": pod_name, "dst": "sentinel-prod-db-1" if svc != "db" else "volume-wal", "proto": "TCP", "port": 5432 if svc != "db" else 0, "kbps": round(c.get("rps", 10) * 2.4, 1), "rtt_ms": round(c.get("p95_ms", 20) * 0.25, 2)},
            ],
            "traces": [
                {"trace_id": f"tr_{hashlib.md5(pod_name.encode()).hexdigest()[:10]}", "span": f"HTTP {svc.upper()}", "duration_ms": c.get("p95_ms", 25.0), "status": "ERROR" if c.get("error_rate", 0) > 0.1 else "OK"},
            ],
        }
        containers_out.append(enriched_c)
        pods.append({
            "pod_name": pod_name,
            "container_id": c["id"],
            "service": svc,
            "namespace": ns,
            "cluster": cluster,
            "node": node,
            "ip": enriched_c["ip"],
            "qos": enriched_c["qos"],
            "status": p_status,
            "phase": "Running" if p_status != "Error" else "Failed",
            "ready": ready_str,
            "restarts": c.get("restarts", 0),
            "age": age_str,
            "cpu_pct": c["cpu_pct"],
            "mem_mb": c["mem_mb"],
            "mem_pct": c["mem_pct"],
            "labels": enriched_c["k8s_labels"],
            "incident_id": c.get("incident_id"),
            "container": enriched_c,
        })

    # 2. Add scaled synthetic fleet workloads matching Datadog reference density (160+ containers/pods, 20+ short_images, CrashLoopBackOff samples)
    fleet_specs = [
        ("rails-storefront", "web", "demo-11287-aks-northcentralus", "default", 15, "CrashLoopBackOff", 18.4, 1840.0),
        ("rails-storefront", "web", "demo-11287-us-prod-central", "default", 10, "Running", 7.2, 1980.0),
        ("auth-dotnet", "security", "demo-11287-aks-northcentralus", "default", 2, "CrashLoopBackOff", 11.5, 420.0),
        ("auth-dotnet", "security", "demo-11287-us-prod-east", "default", 10, "Running", 6.4, 380.0),
        ("ad-auction", "ads", "demo-11287-us-prod-central", "default", 14, "Running", 14.2, 760.0),
        ("ad-auction", "ads", "prod-11287-demo", "default", 8, "Running", 12.1, 690.0),
        ("checkout-payments", "payments", "sentinel-prod-aks", "sentinel-prod", 10, "Running", 22.8, 920.0),
        ("billing-grpc", "payments", "demo-11287-us-prod-east", "payments", 10, "Running", 16.4, 640.0),
        ("inventory-cache", "core", "demo-dpn-us-west", "storefront", 10, "Running", 9.8, 1280.0),
        ("search-indexer", "search", "demo-dpn-us-west", "storefront", 8, "Running", 34.6, 1540.0),
        ("order-fulfillment", "fulfillment", "prod-11287-demo", "default", 10, "Running", 15.2, 512.0),
        ("fraud-scoring", "ml", "events-alerting-prod", "payments", 8, "Running", 48.5, 1920.0),
        ("notification-relay", "comms", "events-alerting-prod", "default", 8, "Running", 3.1, 164.0),
        ("cdn-edge-proxy", "edge", "us-staging", "default", 8, "Running", 5.8, 220.0),
        ("kafka-consumer", "streaming", "events-alerting-prod", "kube-system", 8, "Running", 26.4, 880.0),
        ("redis-session", "cache", "demo-11287-us-prod-central", "default", 8, "Running", 4.7, 1024.0),
        ("metrics-aggregator", "observability", "us-staging", "kube-system", 6, "Pending", 12.0, 340.0),
        ("telemetry-ingestor", "observability", "sentinel-twin-sandbox", "sentinel-twin", 6, "Running", 8.9, 256.0),
    ]
    rng = random.Random(42)
    for spec_idx, (app_name, team, cl, ns, count, base_st, base_cpu, base_mem) in enumerate(fleet_specs):
        cl_nodes = nodes_by_cluster.get(cl, ["sentinel-node-prod-01"])
        for i in range(count):
            cid = f"{app_name}-{spec_idx}-{i+1}"
            pname = f"{app_name}-69b44dfb55-{hashlib.md5(cid.encode()).hexdigest()[:5]}"
            cpu = round(max(0.2, base_cpu + rng.uniform(-3.2, 9.5)), 1)
            mem = round(max(48.0, base_mem + rng.uniform(-110.0, 140.0)), 1)
            node = cl_nodes[i % len(cl_nodes)]
            is_crash = base_st == "CrashLoopBackOff"
            is_pend = base_st == "Pending"
            restarts = rng.randint(9, 29) if is_crash else (1 if rng.random() < 0.08 else 0)
            age_days = rng.randint(1, 15)
            age_str = f"{rng.randint(43, 58)} mins" if is_crash and i % 3 == 0 else (f"{rng.randint(1, 3)} hours" if is_crash else f"{age_days} days")

            c_obj = {
                "id": cid,
                "name": f"{app_name}_{pname}",
                "pod_name": pname,
                "service": app_name,
                "namespace": ns,
                "cluster": cl,
                "node": node,
                "ip": _ip_for(pname),
                "qos": "Guaranteed" if base_mem >= 1024 else "Burstable",
                "tier": team,
                "status": "restarting" if is_crash else "running",
                "pod_status": base_st,
                "health": "unhealthy" if is_crash else ("degraded" if is_pend else "healthy"),
                "ready": "0 / 1" if (is_crash or is_pend) else "1 / 1",
                "cpu_pct": cpu,
                "cpu_limit": 100.0,
                "mem_mb": mem,
                "mem_limit_mb": 2048.0,
                "mem_pct": round((mem / 2048.0) * 100, 1),
                "restarts": restarts,
                "uptime_s": 180 if is_crash else (7200 + i * 1800),
                "age": age_str,
                "image_tag": f"v2.{(spec_idx % 5) + 1}.{i % 3}",
                "short_image": f"{app_name}:v2.{(spec_idx % 5) + 1}",
                "replicas": count,
                "rps": round(45.0 + rng.uniform(5, 190), 1),
                "p95_ms": round((240.0 if is_crash else 22.0) + rng.uniform(0, 65), 1),
                "error_rate": 0.18 if is_crash else round(rng.uniform(0.0005, 0.009), 4),
                "tx_kbps": round(11.5 + rng.uniform(2, 85), 1),
                "rx_kbps": round(4.2 + rng.uniform(1, 48), 1),
                "net_tx_kbps": round(18.0 + rng.uniform(0, 60), 1),
                "net_rx_kbps": round(9.0 + rng.uniform(0, 40), 1),
                "k8s_labels": {"team": team, "service": app_name, "app": app_name, "chart_name": f"dd-trace-{app_name}"},
                "labels": {"team": team, "service": app_name, "namespace": ns},
                "processes": [
                    {"pid": 1, "user": "www", "cpu": round(cpu * 0.85, 1), "rss_mb": round(mem * 0.88, 1), "cmd": f"/usr/local/bin/{app_name} --workers 4"},
                    {"pid": 18, "user": "otel", "cpu": round(cpu * 0.15, 1), "rss_mb": round(mem * 0.12, 1), "cmd": "datadog-agent trace-agent"},
                ],
                "network_flows": [
                    {"src": pname, "dst": "sentinel-prod-api-1", "proto": "TCP", "port": 8000, "kbps": round(24.6 + rng.uniform(5, 80), 1), "rtt_ms": round(1.8 + rng.uniform(0.2, 6.0), 2)},
                ],
                "traces": [
                    {"trace_id": f"tr_{hashlib.md5(pname.encode()).hexdigest()[:10]}", "span": f"GET /{app_name}/health", "duration_ms": round(14.2 + rng.uniform(2, 45), 1), "status": "ERROR" if is_crash else "OK"},
                ],
                "is_fleet_sample": True,
            }
            containers_out.append(c_obj)
            pods.append({
                "pod_name": pname,
                "container_id": cid,
                "service": app_name,
                "namespace": ns,
                "cluster": cl,
                "node": node,
                "ip": c_obj["ip"],
                "qos": c_obj["qos"],
                "status": base_st,
                "phase": "Running" if not is_crash else "Running",
                "ready": c_obj["ready"],
                "restarts": restarts,
                "age": age_str,
                "cpu_pct": cpu,
                "mem_mb": mem,
                "mem_pct": c_obj["mem_pct"],
                "labels": c_obj["k8s_labels"],
                "incident_id": None,
                "container": c_obj,
            })

    # 3. Deployments & ReplicaSets & Services & Clusters & Nodes summaries
    dep_map: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    for p in pods:
        dep_map.setdefault((p["cluster"], p["namespace"], p["service"]), []).append(p)

    deployments = []
    replica_sets = []
    services_list = []
    for (cl, ns, svc), plist in dep_map.items():
        ready_cnt = sum(1 for p in plist if p["status"] == "Running")
        dep_name = f"{ns}-{svc}" if svc in ("gateway", "api", "db", "worker") else svc
        deployments.append({
            "name": dep_name,
            "service": svc,
            "namespace": ns,
            "cluster": cl,
            "current_desired": f"{ready_cnt} / {len(plist)}",
            "up_to_date": len(plist),
            "available": ready_cnt,
            "unavailable": max(0, len(plist) - ready_cnt),
            "age": plist[0]["age"],
            "labels": plist[0]["labels"],
            "replica_sets": [
                {
                    "name": f"{svc}-69b44dfb55",
                    "outdated": False,
                    "current_desired": f"{len(plist)} / {len(plist)}",
                    "ready": ready_cnt,
                    "available": ready_cnt,
                    "age": "2 hours",
                },
                {
                    "name": f"{svc}-d84476",
                    "outdated": True,
                    "current_desired": "0 / 0",
                    "ready": 0,
                    "available": 0,
                    "age": "6 days",
                },
                {
                    "name": f"{svc}-6d8545785d",
                    "outdated": True,
                    "current_desired": "0 / 0",
                    "ready": 0,
                    "available": 0,
                    "age": "8 days",
                },
            ],
        })
        replica_sets.append({
            "name": f"{svc}-rs-{hashlib.md5((cl+ns+svc).encode()).hexdigest()[:6]}",
            "deployment": dep_name,
            "service": svc,
            "cluster": cl,
            "namespace": ns,
            "desired": len(plist),
            "current": len(plist),
            "ready": ready_cnt,
            "age": plist[0]["age"],
            "labels": plist[0]["labels"],
        })
        services_list.append({
            "name": f"{svc}-{cl.split('-')[0]}" if cl not in ("sentinel-prod-aks", "sentinel-twin-sandbox") else svc,
            "service": svc,
            "cluster": cl,
            "namespace": ns,
            "type": "LoadBalancer" if svc in ("gateway", "rails-storefront", "cdn-edge-proxy") else "ClusterIP",
            "cluster_ip": _ip_for(cl + ns + svc),
            "ports": "80/TCP" if svc in ("gateway", "rails-storefront") else ("5432/TCP" if svc == "db" else "8000/TCP"),
            "endpoints": ready_cnt,
            "age": plist[0]["age"],
            "labels": plist[0]["labels"],
        })

    cluster_specs = [
        ("demo-11287-aks-northcentralus", "v1.30.6", "12 months", 25, 112.0, 116, 394.0, 512),
        ("demo-11287-us-prod-central", "v1.30.5-gke.502", "1 year", 15, 238.0, 240, 333.0, 768),
        ("demo-11287-us-prod-east", "v1.30.5-gke.502", "1 year", 16, 254.0, 256, 346.0, 768),
        ("demo-dpn-us-west", "v1.30.5-gke.502", "11 months", 12, 191.0, 192, 702.0, 1024),
        ("events-alerting-prod", "v1.29.8", "1 month", 9, 143.0, 144, 518.0, 512),
        ("prod-11287-demo", "v1.30.4-eks-768", "1 year", 11, 87.0, 88, 352.0, 384),
        ("us-staging", "v1.30.5-gke.502", "1 year", 15, 238.0, 240, 333.0, 768),
        ("sentinel-prod-aks", "v1.31.2-aks.1", "4 months", 2, 14.8, 64, 42.6, 256),
        ("sentinel-twin-sandbox", "v1.31.2-twin.1", "4 months", 1, 5.4, 16, 12.4, 64),
    ]
    clusters_table = []
    for cl_name, ver, age, n_cnt, cpu_used, cpu_sum, mem_used_gb, mem_cap_gb in cluster_specs:
        cl_pods = [p for p in pods if p["cluster"] == cl_name]
        live_cpu_bump = round(sum(p["cpu_pct"] for p in cl_pods) / 100.0, 2)
        used_c = round(min(cpu_sum - 0.5, cpu_used + live_cpu_bump * 0.1), 1)
        clusters_table.append({
            "name": cl_name,
            "age": age,
            "version": ver,
            "node_count": n_cnt,
            "cpu_capacity": f"{used_c} / {cpu_sum} CPUs",
            "cpu_usage_pct": round((used_c / max(1, cpu_sum)) * 100, 2),
            "mem_usage": f"{mem_used_gb} / {mem_cap_gb} GiB",
            "mem_usage_pct": round((mem_used_gb / max(1, mem_cap_gb)) * 100, 2),
            "pods_count": len(cl_pods),
            "status": "Degraded" if any(p["status"] != "Running" for p in cl_pods) else "Healthy",
        })

    nodes_table = []
    for n in nodes_catalog:
        n_pods = [p for p in pods if p["node"] == n["name"]]
        cpu_pct = round(max(2.1, sum(p["cpu_pct"] for p in n_pods) / max(1, n["cpu_cap"]) * 2.2), 1)
        mem_pct = round(max(4.5, (sum(p["mem_mb"] for p in n_pods) / (n["mem_gb"] * 1024)) * 100 * 3.5), 1)
        nodes_table.append({
            **n,
            "status": "Ready",
            "pods": len(n_pods),
            "cpu_pct": min(96.0, cpu_pct),
            "mem_pct": min(94.0, mem_pct),
            "age": "4 months",
        })

    # 4. Generate 120 APM Spans & Traces (for Traces Live Search & Drawer Traces tab)
    spans = []
    span_templates = [
        ("api", "POST /orders", "POST", 200, 30.1, False),
        ("api", "OrdersController#create", "POST", 200, 28.4, True),
        ("gateway", "ApplicationController#health", "GET", 200, 14.2, True),
        ("rails-storefront", "ShoppingCartController#add_item", "POST", 302, 486.0, True),
        ("rails-storefront", "CartsController#show", "GET", 200, 115.0, True),
        ("worker", "PoisonJobProcessor#perform", "JOB", 500, 312.0, False),
        ("db", "SELECT orders WHERE user_id=?", "SQL", 200, 6.5, True),
        ("checkout-payments", "PaymentGateway#authorize", "POST", 200, 94.2, True),
        ("fraud-scoring", "FraudScorer#evaluate", "GRPC", 200, 62.8, True),
        ("auth-dotnet", "TokenValidator#verify", "POST", 500, 184.5, True),
        ("ad-auction", "BidEngine#rank", "GRPC", 200, 19.4, True),
        ("billing-grpc", "InvoiceService#issue", "GRPC", 200, 41.7, True),
    ]
    for idx in range(120):
        svc, res, meth, base_code, base_dur, base_top = span_templates[idx % len(span_templates)]
        live_c = next((c for c in containers_out if c["namespace"] == "sentinel-prod" and c["service"] == svc), None)
        code = base_code
        dur = round(base_dur + ((idx * 17) % 35) - 10, 1)
        dur = max(2.1, dur)
        if live_c and live_c.get("error_rate", 0) > 0.1 and svc in ("api", "worker", "gateway"):
            code = 500
            dur = round(live_c.get("p95_ms", 250.0), 1)
        elif code == 500 and live_c and live_c.get("error_rate", 0) < 0.05:
            code = 200
            dur = round(live_c.get("p95_ms", 24.0), 1)

        sec = 59 - (idx % 60)
        mins = 15 - (idx // 60)
        spans.append({
            "id": f"sp_{idx+1:04d}",
            "ts": f"15:{mins:02d}:{sec:02d}.{100 + (idx * 37) % 890}",
            "service": svc,
            "cluster": "sentinel-prod-aks" if svc in ("api", "gateway", "worker", "db") else "demo-11287-aks-northcentralus",
            "namespace": "sentinel-prod" if svc in ("api", "gateway", "worker", "db") else "default",
            "deployment": f"sentinel-prod-{svc}",
            "resource": res,
            "duration_ms": dur,
            "method": meth,
            "status_code": code,
            "status": "Error" if code >= 500 else "Ok",
            "top_level": base_top,
            "content": {"duration": dur, "service": svc, "http_method": meth, "status_code": code, "trace_id": f"tr_{idx+101:04x}"},
        })

    return {
        "containers": containers_out,
        "pods": pods,
        "clusters": clusters_table,
        "deployments": deployments,
        "replica_sets": replica_sets,
        "services": services_list,
        "nodes": nodes_table,
        "spans": spans,
    }
