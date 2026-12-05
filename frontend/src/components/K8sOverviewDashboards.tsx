import React, { useMemo, useState } from 'react';
import {
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { SentinelSnapshot } from '../types/sentinel';

export type K8sDashboardMode = 'replicasets' | 'pods' | 'deployments';

interface Props {
  snapshot: SentinelSnapshot;
  metricHistory: SentinelSnapshot['metric_history'];
  envFilter?: 'prod' | 'twin' | 'both';
  initialMode?: K8sDashboardMode;
}

const SERIES_COLORS = [
  '#5B9BD5',
  '#4472C4',
  '#70AD47',
  '#FFC000',
  '#ED7D31',
  '#A5A5A5',
  '#264478',
  '#9E480E',
];

const GREEN_SHADES = ['#15803D', '#16A34A', '#22C55E', '#4ADE80', '#86EFAC'];
const WARN_SHADES = ['#B91C1C', '#DC2626', '#EA580C', '#F59E0B', '#FACC15'];

function buildTimeLabels(n: number): string[] {
  const labels: string[] = [];
  const baseMin = 9 * 60 + 10;
  for (let i = 0; i < n; i++) {
    const m = baseMin + i * 3;
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    labels.push(`${hh}:${mm}`);
  }
  return labels;
}

export const K8sOverviewDashboards: React.FC<Props> = ({
  snapshot,
  metricHistory,
  envFilter = 'both',
  initialMode = 'replicasets',
}) => {
  const [mode, setMode] = useState<K8sDashboardMode>(initialMode);
  const [scopeCluster, setScopeCluster] = useState('ALL');
  const [scopeNs, setScopeNs] = useState('ALL');
  const [scopeSub, setScopeSub] = useState('ALL');

  const inv = snapshot.inventory || {
    containers: [],
    pods: [],
    clusters: [],
    deployments: [],
    replica_sets: [],
    services: [],
    nodes: [],
    spans: [],
  };

  const clusterOptions = useMemo(
    () => Array.from(new Set(inv.clusters.map((c: any) => String(c.name)))),
    [inv.clusters]
  );
  const nsOptions = useMemo(
    () => Array.from(new Set(inv.pods.map((p: any) => String(p.namespace || 'default')))),
    [inv.pods]
  );

  // Scoped datasets
  const matchesEnv = (ns: string) => {
    if (envFilter === 'prod') return ns !== 'sentinel-twin';
    if (envFilter === 'twin') return ns === 'sentinel-twin';
    return true;
  };

  const scopedDeps = useMemo(
    () =>
      inv.deployments.filter((d: any) => {
        if (!matchesEnv(String(d.namespace || ''))) return false;
        if (scopeCluster !== 'ALL' && d.cluster !== scopeCluster) return false;
        if (scopeNs !== 'ALL' && d.namespace !== scopeNs) return false;
        return true;
      }),
    [inv.deployments, scopeCluster, scopeNs, envFilter]
  );

  const scopedRS = useMemo(
    () =>
      inv.replica_sets.filter((r: any) => {
        if (!matchesEnv(String(r.namespace || ''))) return false;
        if (scopeCluster !== 'ALL' && r.cluster !== scopeCluster) return false;
        if (scopeNs !== 'ALL' && r.namespace !== scopeNs) return false;
        if (scopeSub !== 'ALL' && r.name !== scopeSub) return false;
        return true;
      }),
    [inv.replica_sets, scopeCluster, scopeNs, scopeSub, envFilter]
  );

  const scopedPods = useMemo(
    () =>
      inv.pods.filter((p: any) => {
        if (!matchesEnv(String(p.namespace || ''))) return false;
        if (scopeCluster !== 'ALL' && p.cluster !== scopeCluster) return false;
        if (scopeNs !== 'ALL' && p.namespace !== scopeNs) return false;
        if (scopeSub !== 'ALL' && p.service !== scopeSub) return false;
        return true;
      }),
    [inv.pods, scopeCluster, scopeNs, scopeSub, envFilter]
  );

  // ReplicaSets metrics
  const rsCount = scopedRS.length;
  const rsReplicas = scopedRS.reduce((a: number, r: any) => a + Number(r.current || 0), 0);
  const rsDesired = scopedRS.reduce((a: number, r: any) => a + Number(r.desired || 0), 0);
  const rsReady = scopedRS.reduce((a: number, r: any) => a + Number(r.ready || 0), 0);
  const rsNotReady = Math.max(0, rsDesired - rsReady);
  const inactiveRS = scopedDeps.reduce(
    (a: number, d: any) => a + (d.replica_sets?.filter((x: any) => x.outdated).length || 0),
    0
  );

  const rsTopBySize = useMemo(
    () => [...scopedRS].sort((a: any, b: any) => Number(b.desired || 0) - Number(a.desired || 0)).slice(0, 10),
    [scopedRS]
  );
  const maxRsSize = Math.max(1, ...rsTopBySize.map((r: any) => Number(r.desired || 0)));

  // Time-series points for ReplicaSets stacked charts
  const rsSeriesData = useMemo(() => {
    const pts = 24;
    const labels = buildTimeLabels(pts);
    const top6 = rsTopBySize.slice(0, 6);
    return labels.map((t, idx) => {
      const dip = idx >= 11 && idx <= 15 ? 0.72 + (idx - 11) * 0.04 : 1;
      const spikeNotReady = idx >= 11 && idx <= 19 ? Math.max(2, Math.round(rsNotReady * (idx === 13 ? 1.4 : 0.85))) : Math.max(0, Math.round(rsNotReady * 0.15));
      const row: Record<string, any> = {
        t,
        activeRS: rsCount,
        inactiveRS,
        notReadyTotal: spikeNotReady,
      };
      top6.forEach((r: any, sIdx: number) => {
        const key = `s${sIdx}`;
        const desiredVal = Number(r.desired || 1);
        const readyVal = Math.max(0, Math.round(Number(r.ready || 1) * dip));
        const unreadyVal = Math.max(0, desiredVal - readyVal);
        row[`des_${key}`] = desiredVal;
        row[`rdy_${key}`] = readyVal;
        row[`nr_${key}`] = unreadyVal;
      });
      return row;
    });
  }, [rsTopBySize, rsCount, inactiveRS, rsNotReady]);

  // Pods Overview metrics & multi-line series
  const podsRunningCount = scopedPods.filter((p: any) => p.status === 'Running').length;
  const podsBad = scopedPods.filter((p: any) => p.status !== 'Running');

  const badByNs = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of podsBad) {
      const k = `${p.namespace || 'default'}, ${String(p.status || 'pending').toLowerCase()}`;
      m.set(k, (m.get(k) || 0) + 1);
    }
    return Array.from(m.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
  }, [podsBad]);
  const maxBad = Math.max(1, ...badByNs.map((x) => x[1]));

  const topCpuPods = useMemo(
    () => [...scopedPods].sort((a: any, b: any) => Number(b.cpu_pct || 0) - Number(a.cpu_pct || 0)).slice(0, 5),
    [scopedPods]
  );
  const topMemPods = useMemo(
    () => [...scopedPods].sort((a: any, b: any) => Number(b.mem_mb || 0) - Number(a.mem_mb || 0)).slice(0, 5),
    [scopedPods]
  );

  const podsTimeSeries = useMemo(() => {
    const pts = 24;
    const labels = buildTimeLabels(pts);
    const namespaces = Array.from(new Set(scopedPods.map((p: any) => String(p.namespace || 'default')))).slice(0, 6);

    return labels.map((t, idx) => {
      const spike = idx === 4 || idx === 8 ? 1.28 : 1.0;
      const wave = Math.sin(idx * 0.45) * 4;
      const row: Record<string, any> = {
        t,
        runningTotal: Math.round(podsRunningCount * spike + wave * 0.4),
        phaseRunning: podsRunningCount,
        phasePending: scopedPods.filter((p: any) => p.status === 'Pending').length,
        phaseCrash: scopedPods.filter((p: any) => p.status === 'CrashLoopBackOff' || p.status === 'Error').length,
      };
      namespaces.forEach((ns, nIdx) => {
        const cnt = scopedPods.filter((p: any) => (p.namespace || 'default') === ns && p.status === 'Running').length;
        row[`ns_${nIdx}`] = Math.round(cnt * spike);
      });
      topCpuPods.forEach((p: any, pIdx: number) => {
        const base = Number(p.cpu_pct || 10);
        row[`cpu_${pIdx}`] = Number(Math.max(0.5, base + Math.sin(idx * 0.6 + pIdx) * 3.8).toFixed(2));
      });
      topMemPods.forEach((p: any, pIdx: number) => {
        const baseGb = Number(p.mem_mb || 256) / 1024;
        row[`mem_${pIdx}`] = Number(Math.max(0.05, baseGb + Math.cos(idx * 0.35 + pIdx) * 0.08).toFixed(2));
      });
      return row;
    });
  }, [scopedPods, podsRunningCount, topCpuPods, topMemPods]);

  const weeklyChanges = useMemo(() => {
    const svcs = Array.from(new Set(scopedPods.map((p: any) => String(p.service)))).slice(0, 5);
    const deltas = [-0.006, -0.015, -0.016, -0.034, -0.14];
    return svcs.map((s, idx) => ({ label: s, val: deltas[idx % deltas.length] }));
  }, [scopedPods]);

  // Deployments metrics (mode === 'deployments')
  const totalReplicas = scopedDeps.reduce((a: number, d: any) => a + Number(d.up_to_date || 0), 0);
  const availReplicas = scopedDeps.reduce((a: number, d: any) => a + Number(d.available || 0), 0);
  const unavailReplicas = Math.max(0, totalReplicas - availReplicas);

  return (
    <div className="space-y-3">
      {/* Top Datadog-style Dashboard Header & Scope Variables */}
      <div className="p-3 rounded-xl bg-panel border border-borderCol space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-txt">Kubernetes</span>
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as K8sDashboardMode);
                setScopeSub('ALL');
              }}
              className="px-2.5 py-1 rounded-lg bg-[#0B66C3] text-white text-xs font-semibold outline-none cursor-pointer"
            >
              <option value="replicasets">Replicasets Overview</option>
              <option value="pods">Pods Overview</option>
              <option value="deployments">Deployments Overview</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="px-2 py-1 rounded bg-panelAlt border border-borderCol text-muted">$scope: *</span>
            <select
              value={scopeCluster}
              onChange={(e) => setScopeCluster(e.target.value)}
              className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-txt outline-none"
            >
              <option value="ALL">$kube_cluster_name: *</option>
              {clusterOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={scopeNs}
              onChange={(e) => setScopeNs(e.target.value)}
              className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-txt outline-none"
            >
              <option value="ALL">$kube_namespace: *</option>
              {nsOptions.map((ns) => (
                <option key={ns} value={ns}>
                  {ns}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* MODE 1: KUBERNETES REPLICASETS OVERVIEW (Screenshot 1) */}
      {mode === 'replicasets' && (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-panel border border-borderCol space-y-3">
            <div className="text-xs font-semibold text-center text-muted uppercase tracking-wider bg-panelAlt py-1 rounded">
              Overview
            </div>

            {/* Row 1: 4 Big KPI Tiles + ReplicaSets By Size + Replicas Ready */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-5 grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-3 rounded-lg bg-[#22A861] text-white flex flex-col justify-between">
                  <div className="text-[11px] opacity-95">ReplicaSets</div>
                  <div className="text-3xl font-bold tabular-nums mt-2">{rsCount}</div>
                </div>
                <div className="p-3 rounded-lg bg-panelAlt border border-borderCol flex flex-col justify-between">
                  <div className="text-[11px] text-muted">Replicas</div>
                  <div className="text-3xl font-bold tabular-nums mt-2 text-[#22A861]">{rsReplicas}</div>
                </div>
                <div className="p-3 rounded-lg bg-panelAlt border border-borderCol flex flex-col justify-between">
                  <div className="text-[11px] text-muted">Desired</div>
                  <div className="text-3xl font-bold tabular-nums mt-2 text-[#22A861]">{rsDesired}</div>
                </div>
                <div className="p-3 rounded-lg bg-panelAlt border border-borderCol flex flex-col justify-between">
                  <div className="text-[11px] text-muted">Ready</div>
                  <div className="text-3xl font-bold tabular-nums mt-2 text-[#22A861]">{rsReady}</div>
                </div>
              </div>

              <div className="lg:col-span-4 p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1.5">ReplicaSets By Size</div>
                <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                  {rsTopBySize.map((r: any) => {
                    const w = Math.max(8, Math.round((Number(r.desired || 0) / maxRsSize) * 100));
                    return (
                      <div key={r.name} className="flex items-center gap-2 text-[10px] font-mono">
                        <span className="w-8 text-right font-semibold text-txt shrink-0">
                          {Number(r.desired || 0).toFixed(2)}
                        </span>
                        <div className="flex-1 bg-panel rounded overflow-hidden relative h-3.5 flex items-center">
                          <div className="h-full bg-blue-500/25" style={{ width: `${w}%` }} />
                          <span className="absolute left-1.5 truncate text-[10px] text-txt">
                            {r.cluster}, {r.namespace}, {r.name}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-3 p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1">Replicas Ready</div>
                <div className="h-28">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={rsSeriesData}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 9, fill: 'var(--muted)' }} interval={5} />
                      <YAxis width={28} tick={{ fontSize: 9, fill: 'var(--muted)' }} />
                      <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 10 }} />
                      {rsTopBySize.slice(0, 6).map((_, idx) => (
                        <Area
                          key={idx}
                          type="monotone"
                          dataKey={`rdy_s${idx}`}
                          stackId="1"
                          stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          fillOpacity={0.75}
                        />
                      ))}
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Row 2: Active ReplicaSets | Inactive ReplicaSets | Replicas Changes | Replicas Not Ready */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1">Active ReplicaSets</div>
                <div className="h-28">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={rsSeriesData}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 9, fill: 'var(--muted)' }} interval={6} />
                      <YAxis width={26} tick={{ fontSize: 9, fill: 'var(--muted)' }} />
                      <Line type="monotone" dataKey="activeRS" stroke="#3B82F6" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1">Inactive ReplicaSets</div>
                <div className="h-28">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={rsSeriesData}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 9, fill: 'var(--muted)' }} interval={6} />
                      <YAxis width={26} tick={{ fontSize: 9, fill: 'var(--muted)' }} />
                      <Line type="monotone" dataKey="inactiveRS" stroke="#2563EB" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1.5">Replicas Changes</div>
                <div className="space-y-1 max-h-28 overflow-y-auto text-[10px] font-mono">
                  {rsTopBySize.slice(0, 7).map((r: any) => (
                    <div key={r.name} className="flex items-center justify-between text-muted border-b border-borderCol/40 pb-0.5">
                      <span className="truncate max-w-[160px] text-txt">{r.cluster}, {r.name}</span>
                      <span className="font-semibold text-txt">{Math.max(0, Number(r.desired || 0) - Number(r.ready || 0))}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1">Replicas Not Ready</div>
                <div className="h-28">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={rsSeriesData}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 9, fill: 'var(--muted)' }} interval={6} />
                      <YAxis width={26} tick={{ fontSize: 9, fill: 'var(--muted)' }} />
                      <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 10 }} />
                      <Area type="monotone" dataKey="notReadyTotal" stroke="#2563EB" fill="#60A5FA" fillOpacity={0.55} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Replicas by ReplicaSets */}
          <div className="p-3 rounded-xl bg-panel border border-borderCol space-y-3">
            <div className="text-xs font-semibold text-center text-muted uppercase tracking-wider bg-panelAlt py-1 rounded">
              Replicas by ReplicaSets
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[
                { title: 'Replicas', prefix: 'des', palette: SERIES_COLORS },
                { title: 'Replicas Desired', prefix: 'des', palette: ['#0EA5E9', '#38BDF8', '#7DD3FC', '#0284C7', '#BAE6FD', '#0369A1'] },
                { title: 'Replicas Ready', prefix: 'rdy', palette: GREEN_SHADES },
                { title: 'Replicas Desired but Not Ready', prefix: 'nr', palette: WARN_SHADES },
              ].map((cfg) => (
                <div key={cfg.title} className="p-3 rounded-lg bg-panelAlt/50 border border-borderCol">
                  <div className="text-xs font-semibold text-txt mb-2">{cfg.title}</div>
                  <div className="h-44">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={rsSeriesData}>
                        <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                        <XAxis dataKey="t" tick={{ fontSize: 10, fill: 'var(--muted)' }} interval={4} />
                        <YAxis width={32} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                        <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 11 }} />
                        {rsTopBySize.slice(0, 5).map((r: any, idx: number) => (
                          <Area
                            key={r.name}
                            type="monotone"
                            name={r.name}
                            dataKey={`${cfg.prefix}_s${idx}`}
                            stackId="1"
                            stroke={cfg.palette[idx % cfg.palette.length]}
                            fill={cfg.palette[idx % cfg.palette.length]}
                            fillOpacity={0.75}
                          />
                        ))}
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODE 2: KUBERNETES PODS OVERVIEW (Screenshot 2) */}
      {mode === 'pods' && (
        <div className="space-y-3">
          <div className="p-3 rounded-xl bg-panel border border-borderCol space-y-3">
            <div className="text-xs font-semibold text-center text-muted uppercase tracking-wider bg-panelAlt py-1 rounded">
              Overview
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1">Pods Running</div>
                <div className="h-32">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={podsTimeSeries}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 9, fill: 'var(--muted)' }} interval={6} />
                      <YAxis width={28} tick={{ fontSize: 9, fill: 'var(--muted)' }} />
                      <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 10 }} />
                      <Line type="monotone" dataKey="runningTotal" stroke="#2563EB" strokeWidth={1.8} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1">Pods running by Namespace</div>
                <div className="h-32">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={podsTimeSeries}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 9, fill: 'var(--muted)' }} interval={6} />
                      <YAxis width={28} tick={{ fontSize: 9, fill: 'var(--muted)' }} />
                      <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 10 }} />
                      {[0, 1, 2, 3, 4].map((idx) => (
                        <Area
                          key={idx}
                          type="monotone"
                          dataKey={`ns_${idx}`}
                          stackId="1"
                          stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          fillOpacity={0.7}
                        />
                      ))}
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1.5">Pods Running (changed weekly)</div>
                <div className="space-y-2 pt-1">
                  {weeklyChanges.map((item) => (
                    <div key={item.label} className="flex items-center gap-2 text-[10px] font-mono">
                      <span className="w-24 truncate text-txt">{item.label}</span>
                      <span className="w-12 text-right text-muted">{item.val}</span>
                      <div className="flex-1 flex justify-end">
                        <div
                          className="h-3 bg-rose-400/75 rounded-sm"
                          style={{ width: `${Math.min(100, Math.abs(item.val) * 650)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-[11px] font-semibold text-txt mb-1.5">Pods in Bad Phase by Namespaces</div>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {badByNs.length === 0 ? (
                    <div className="text-[11px] text-healthy py-4 text-center">0 pods in bad phase</div>
                  ) : (
                    badByNs.map(([lbl, cnt]) => (
                      <div key={lbl} className="flex items-center gap-2 text-[10px] font-mono">
                        <span className="w-8 text-right font-semibold text-txt">{cnt}</span>
                        <div className="flex-1 relative h-3.5 bg-panel rounded overflow-hidden flex items-center">
                          <div
                            className="h-full bg-rose-400/65"
                            style={{ width: `${Math.max(12, Math.round((cnt / maxBad) * 100))}%` }}
                          />
                          <span className="absolute left-1.5 truncate text-[10px] text-txt">{lbl}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Pods CPU & Memory Multi-Line Charts + Legend Tables + Top Lists */}
          <div className="p-3 rounded-xl bg-panel border border-borderCol space-y-3">
            <div className="text-xs font-semibold text-center text-muted uppercase tracking-wider bg-panelAlt py-1 rounded">
              Pods
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {/* CPU Usage by Pod */}
              <div className="p-3 rounded-lg bg-panelAlt/50 border border-borderCol space-y-2">
                <div className="text-xs font-semibold text-txt">CPU Usage by Pod</div>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={podsTimeSeries}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 10, fill: 'var(--muted)' }} interval={4} />
                      <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                      <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 11 }} />
                      {topCpuPods.map((p: any, idx: number) => (
                        <Line
                          key={p.pod_name}
                          type="monotone"
                          name={p.pod_name}
                          dataKey={`cpu_${idx}`}
                          stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          strokeWidth={1.6}
                          dot={false}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[10px] font-mono">
                    <thead>
                      <tr className="text-muted border-b border-borderCol">
                        <th className="py-1 text-left">Pod</th>
                        <th className="py-1 text-right">Value</th>
                        <th className="py-1 text-right">Min</th>
                        <th className="py-1 text-right">Max</th>
                        <th className="py-1 text-left pl-2">Metric</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topCpuPods.slice(0, 4).map((p: any, idx: number) => (
                        <tr key={p.pod_name} className="border-b border-borderCol/40">
                          <td className="py-1 flex items-center gap-1.5 text-txt truncate max-w-[140px]">
                            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: SERIES_COLORS[idx] }} />
                            <span className="truncate">{p.pod_name}</span>
                          </td>
                          <td className="py-1 text-right text-txt">{p.cpu_pct}%</td>
                          <td className="py-1 text-right text-muted">{Math.max(0.5, Number(p.cpu_pct) - 3.2).toFixed(1)}%</td>
                          <td className="py-1 text-right text-muted">{(Number(p.cpu_pct) + 4.1).toFixed(1)}%</td>
                          <td className="py-1 pl-2 text-muted truncate">kubernetes.cpu.usage.total</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Memory Usage by Pod */}
              <div className="p-3 rounded-lg bg-panelAlt/50 border border-borderCol space-y-2">
                <div className="text-xs font-semibold text-txt">Memory Usage by Pod</div>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={podsTimeSeries}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 10, fill: 'var(--muted)' }} interval={4} />
                      <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                      <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 11 }} />
                      {topMemPods.map((p: any, idx: number) => (
                        <Line
                          key={p.pod_name}
                          type="monotone"
                          name={p.pod_name}
                          dataKey={`mem_${idx}`}
                          stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          strokeWidth={1.6}
                          dot={false}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[10px] font-mono">
                    <thead>
                      <tr className="text-muted border-b border-borderCol">
                        <th className="py-1 text-left">Pod</th>
                        <th className="py-1 text-right">Value</th>
                        <th className="py-1 text-right">Min</th>
                        <th className="py-1 text-right">Max</th>
                        <th className="py-1 text-left pl-2">Metric</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topMemPods.slice(0, 4).map((p: any, idx: number) => (
                        <tr key={p.pod_name} className="border-b border-borderCol/40">
                          <td className="py-1 flex items-center gap-1.5 text-txt truncate max-w-[140px]">
                            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: SERIES_COLORS[idx] }} />
                            <span className="truncate">{p.pod_name}</span>
                          </td>
                          <td className="py-1 text-right text-txt">{Math.round(p.mem_mb)} MiB</td>
                          <td className="py-1 text-right text-muted">{Math.max(32, Math.round(p.mem_mb - 60))} MiB</td>
                          <td className="py-1 text-right text-muted">{Math.round(p.mem_mb + 85)} MiB</td>
                          <td className="py-1 pl-2 text-muted truncate">kubernetes.memory.usage</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Bottom Row: Most CPU-intensive | Most memory-intensive | Pods Status Phase */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-xs font-semibold text-txt mb-2">Most CPU-intensive pods</div>
                <div className="space-y-1.5 text-[11px] font-mono">
                  {topCpuPods.slice(0, 4).map((p: any) => (
                    <div key={p.pod_name} className="flex items-center gap-2">
                      <span className="w-12 text-right font-semibold text-txt">{Number(p.cpu_pct).toFixed(2)}</span>
                      <span className="flex-1 truncate px-1.5 py-0.5 rounded bg-blue-500/15 text-txt">{p.pod_name}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-xs font-semibold text-txt mb-2">Most memory-intensive pods</div>
                <div className="space-y-1.5 text-[11px] font-mono">
                  {topMemPods.slice(0, 4).map((p: any) => (
                    <div key={p.pod_name} className="flex items-center gap-2">
                      <span className="w-12 text-right font-semibold text-txt">{(Number(p.mem_mb) / 1024).toFixed(2)}</span>
                      <span className="flex-1 truncate px-1.5 py-0.5 rounded bg-blue-500/15 text-txt">{p.pod_name}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-2.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-xs font-semibold text-txt mb-1">Pods Status Phase</div>
                <div className="h-28">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={podsTimeSeries}>
                      <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                      <XAxis dataKey="t" tick={{ fontSize: 9, fill: 'var(--muted)' }} interval={6} />
                      <YAxis width={28} tick={{ fontSize: 9, fill: 'var(--muted)' }} />
                      <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 10 }} />
                      <Area type="monotone" dataKey="phaseRunning" stackId="1" stroke="#0EA5E9" fill="#38BDF8" fillOpacity={0.8} />
                      <Area type="monotone" dataKey="phasePending" stackId="1" stroke="#F59E0B" fill="#FBBF24" fillOpacity={0.8} />
                      <Area type="monotone" dataKey="phaseCrash" stackId="1" stroke="#EF4444" fill="#F87171" fillOpacity={0.8} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODE 3: KUBERNETES DEPLOYMENTS OVERVIEW */}
      {mode === 'deployments' && (
        <div className="p-3 rounded-xl bg-panel border border-borderCol space-y-3">
          <div className="text-xs font-semibold text-center text-muted uppercase tracking-wider bg-panelAlt py-1 rounded">
            Overview
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
            <div className="p-3 rounded-lg bg-[#22A861] text-white">
              <div className="text-[11px] opacity-90">Deployments</div>
              <div className="text-3xl font-bold tabular-nums mt-1">{scopedDeps.length}</div>
            </div>
            <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
              <div className="text-[11px] text-muted">Replicas</div>
              <div className="text-3xl font-bold tabular-nums mt-1 text-healthy">{totalReplicas}</div>
            </div>
            <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
              <div className="text-[11px] text-muted">Desired</div>
              <div className="text-3xl font-bold tabular-nums mt-1 text-healthy">{totalReplicas}</div>
            </div>
            <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
              <div className="text-[11px] text-muted">Available</div>
              <div className="text-3xl font-bold tabular-nums mt-1 text-healthy">{availReplicas}</div>
            </div>
            <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
              <div className="text-[11px] text-muted">Updated</div>
              <div className="text-3xl font-bold tabular-nums mt-1 text-healthy">{totalReplicas}</div>
            </div>
            <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
              <div className="text-[11px] text-muted">Unavailable</div>
              <div className={`text-3xl font-bold tabular-nums mt-1 ${unavailReplicas > 0 ? 'text-critical' : 'text-txt'}`}>
                {unavailReplicas}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
              <div className="text-[11px] text-muted">Desired Not Avail.</div>
              <div className={`text-3xl font-bold tabular-nums mt-1 ${unavailReplicas > 0 ? 'text-critical' : 'text-txt'}`}>
                {unavailReplicas}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
              <div className="text-[11px] text-muted">Outdated</div>
              <div className="text-3xl font-bold tabular-nums mt-1 text-degraded">{inactiveRS}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="p-3 rounded-lg bg-panelAlt/50 border border-borderCol">
              <div className="text-xs font-semibold text-txt mb-2">Replicas per Deployment (Active Trend)</div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={rsSeriesData}>
                    <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                    <XAxis dataKey="t" tick={{ fontSize: 10, fill: 'var(--muted)' }} interval={4} />
                    <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                    <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 11 }} />
                    {rsTopBySize.slice(0, 5).map((_, idx) => (
                      <Area
                        key={idx}
                        type="monotone"
                        dataKey={`rdy_s${idx}`}
                        stackId="1"
                        stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                        fill={SERIES_COLORS[idx % SERIES_COLORS.length]}
                        fillOpacity={0.75}
                      />
                    ))}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-panelAlt/50 border border-borderCol">
              <div className="text-xs font-semibold text-txt mb-2">Throughput &amp; Latency Under Current Replica Count</div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={metricHistory}>
                    <CartesianGrid strokeDasharray="2 2" stroke="var(--border)" opacity={0.4} />
                    <XAxis dataKey="ts" hide />
                    <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                    <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', fontSize: 11 }} />
                    <Area type="monotone" dataKey="rps" stroke="#0B66C3" fill="#0B66C3" fillOpacity={0.35} strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
