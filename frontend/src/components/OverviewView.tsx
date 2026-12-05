import React from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck, ArrowRight, Zap, Flame, RotateCcw } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, AreaChart, Area } from 'recharts';
import { ContainerInfo, SentinelSnapshot } from '../types/sentinel';
import { ClusterMapView } from './ClusterMapView';
import { K8sOverviewDashboards } from './K8sOverviewDashboards';

interface Props {
  snapshot: SentinelSnapshot;
  metricHistory: SentinelSnapshot['metric_history'];
  envFilter: 'prod' | 'twin' | 'both';
  overviewTab: 'autonomous' | 'k8s_replicasets' | 'k8s_pods' | 'k8s_deployments';
  onChangeOverviewTab: (t: 'autonomous' | 'k8s_replicasets' | 'k8s_pods' | 'k8s_deployments') => void;
  onNavigate: (page: string) => void;
  onSelectContainer: (c: ContainerInfo) => void;
  onSelectIncident: (incId: string) => void;
  onInjectQuick: (faultId: string) => Promise<void>;
  onClearQuick: () => Promise<void>;
}

const LOOP_PHASES = [
  { key: 'DETECT', label: '1. Detect', states: ['WATCHING', 'DETECTED', 'TRIAGED'] },
  { key: 'ANALYZE', label: '2. Analyze (AI)', states: ['DIAGNOSING'] },
  { key: 'REHEARSE', label: '3. Twin Rehearse', states: ['REHEARSING', 'GATED'] },
  { key: 'ACT', label: '4. Recover & Act', states: ['AWAITING_APPROVAL', 'EXECUTING'] },
  { key: 'VERIFY', label: '5. App Verify', states: ['VERIFYING', 'SOAKING', 'ROLLING_BACK'] },
  { key: 'LEARN', label: '6. Learn & Proof', states: ['RESOLVED'] },
];

export const OverviewView: React.FC<Props> = ({
  snapshot,
  metricHistory,
  envFilter,
  overviewTab,
  onChangeOverviewTab,
  onNavigate,
  onSelectContainer,
  onSelectIncident,
  onInjectQuick,
  onClearQuick,
}) => {

  const prodContainers = snapshot.containers.filter((c) => {
    if (envFilter === 'prod') return c.namespace === 'sentinel-prod';
    if (envFilter === 'twin') return c.namespace === 'sentinel-twin';
    return true;
  });
  const healthyCount = prodContainers.filter((c) => c.health === 'healthy').length;
  const activeInc = snapshot.active_incident;
  const p1 = snapshot.incidents.filter((i) => i.priority === 'P1' && i.state !== 'RESOLVED').length;
  const p2 = snapshot.incidents.filter((i) => i.priority === 'P2' && i.state !== 'RESOLVED').length;
  const p3 = snapshot.incidents.filter((i) => i.priority === 'P3' && i.state !== 'RESOLVED').length;

  const pm = (envFilter === 'twin' ? snapshot.twin_metrics : snapshot.prod_metrics) || {};
  const f5Trust = snapshot.trust?.f5_summary;

  return (
    <div className="space-y-4">
      {/* Sub-view Switcher: Autonomous Loop Overview | K8s Replicasets | K8s Pods | K8s Deployments */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borderCol pb-2">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => onChangeOverviewTab('autonomous')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${overviewTab === 'autonomous' ? 'bg-violetAccent text-white' : 'bg-panel border border-borderCol text-muted hover:text-txt'}`}
          >
            Autonomous Operations Overview
          </button>
          <button
            onClick={() => onChangeOverviewTab('k8s_replicasets')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${overviewTab === 'k8s_replicasets' ? 'bg-[#0B66C3] text-white' : 'bg-panel border border-borderCol text-muted hover:text-txt'}`}
          >
            Kubernetes Replicasets Overview
          </button>
          <button
            onClick={() => onChangeOverviewTab('k8s_pods')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${overviewTab === 'k8s_pods' ? 'bg-[#0B66C3] text-white' : 'bg-panel border border-borderCol text-muted hover:text-txt'}`}
          >
            Kubernetes Pods Overview
          </button>
          <button
            onClick={() => onChangeOverviewTab('k8s_deployments')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${overviewTab === 'k8s_deployments' ? 'bg-[#0B66C3] text-white' : 'bg-panel border border-borderCol text-muted hover:text-txt'}`}
          >
            Kubernetes Deployments Overview
          </button>
        </div>
      </div>

      {overviewTab !== 'autonomous' ? (
        <K8sOverviewDashboards
          key={overviewTab}
          snapshot={snapshot}
          metricHistory={metricHistory}
          envFilter={envFilter}
          initialMode={
            overviewTab === 'k8s_replicasets'
              ? 'replicasets'
              : overviewTab === 'k8s_pods'
              ? 'pods'
              : 'deployments'
          }
        />
      ) : (
        <>
      {/* Phase Pipeline Banner + Quick Action Bar */}
      <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-txt uppercase tracking-wider flex items-center gap-2">
            <Zap className="w-4 h-4 text-violetAccent" /> Autonomous Recovery Loop
            <span className="font-mono text-cyanGlow ml-1">
              [{activeInc ? `${activeInc.incident_id} · ${activeInc.state}` : 'WATCHING'}]
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
            <button
              onClick={() => onInjectQuick('F5')}
              className="px-2.5 py-1 rounded bg-critical/15 border border-critical/40 text-critical hover:bg-critical/25 flex items-center gap-1"
            >
              <Flame className="w-3 h-3" /> Trigger F5
            </button>
            <button
              onClick={() => onInjectQuick('F2')}
              className="px-2.5 py-1 rounded bg-degraded/15 border border-degraded/40 text-degraded hover:bg-degraded/25 flex items-center gap-1"
            >
              <Flame className="w-3 h-3" /> Trigger F2
            </button>
            <button
              onClick={onClearQuick}
              className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-muted hover:text-txt flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" /> Clear
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {LOOP_PHASES.map((ph) => {
            const isCurrent = activeInc && ph.states.includes(activeInc.state);
            const isDone = activeInc?.state === 'RESOLVED';
            return (
              <div
                key={ph.key}
                className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center justify-between ${
                  isCurrent
                    ? 'bg-violetAccent/20 border-violetAccent text-txt'
                    : isDone
                    ? 'bg-healthy/10 border-healthy/30 text-healthy'
                    : 'bg-panelAlt border-borderCol text-muted'
                }`}
              >
                <span>{ph.label}</span>
                {isCurrent && <span className="w-2 h-2 rounded bg-cyanGlow" />}
              </div>
            );
          })}
        </div>
      </div>

      {/* Status KPI Tiles */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-[11px] text-muted">Services Healthy</div>
          <div className={`text-xl font-bold tabular-nums mt-1 ${healthyCount === prodContainers.length ? 'text-healthy' : 'text-degraded'}`}>
            {healthyCount}/{prodContainers.length}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-[11px] text-muted">Active Incidents</div>
          <div className="text-sm font-mono font-semibold mt-1.5 flex gap-2">
            <span className="text-critical">P1:{p1}</span>
            <span className="text-degraded">P2:{p2}</span>
            <span className="text-muted">P3:{p3}</span>
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-[11px] text-muted">Journey Probe</div>
          <div className={`text-sm font-mono font-semibold mt-1.5 flex items-center gap-1.5 ${snapshot.journey?.ok ? 'text-healthy' : 'text-critical'}`}>
            {snapshot.journey?.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {snapshot.journey?.ok ? 'PASS' : 'FAIL'}
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-[11px] text-muted">Error Rate</div>
          <div className={`text-xl font-bold tabular-nums mt-1 ${(pm.error_rate || 0) > 0.05 ? 'text-critical' : 'text-txt'}`}>
            {((pm.error_rate || 0) * 100).toFixed(2)}%
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-[11px] text-muted">Latency p95</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-txt">{Number(pm.p95_ms || 0).toFixed(1)} ms</div>
        </div>
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-[11px] text-muted">Throughput</div>
          <div className="text-xl font-bold tabular-nums mt-1 text-txt">{Number(pm.rps || 0).toFixed(1)} rps</div>
        </div>
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-[11px] text-muted">Queue Depth</div>
          <div className={`text-xl font-bold tabular-nums mt-1 ${(pm.queue_depth || 0) > 4 ? 'text-degraded' : 'text-txt'}`}>
            {pm.queue_depth ?? 0}
          </div>
        </div>
      </div>

      {/* Live Multi-Metric Chart Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-xs font-semibold text-txt mb-2 flex justify-between">
            <span>Latency p95 (ms)</span>
            <span className="font-mono text-cyanGlow">{Number(pm.p95_ms || 0).toFixed(1)} ms</span>
          </div>
          <div className="h-32">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metricHistory}>
                <XAxis dataKey="ts" hide />
                <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                <Area type="monotone" dataKey="p95_ms" stroke="var(--cyan)" fill="var(--cyan)" fillOpacity={0.14} strokeWidth={2} dot={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-xs font-semibold text-txt mb-2 flex justify-between">
            <span>Throughput (RPS)</span>
            <span className="font-mono text-healthy">{Number(pm.rps || 0).toFixed(1)} rps</span>
          </div>
          <div className="h-32">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metricHistory}>
                <XAxis dataKey="ts" hide />
                <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                <Area type="monotone" dataKey="rps" stroke="var(--healthy)" fill="var(--healthy)" fillOpacity={0.14} strokeWidth={2} dot={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
          <div className="text-xs font-semibold text-txt mb-2 flex justify-between">
            <span>API Memory (MB) &amp; Queue Depth</span>
            <span className="font-mono text-violetAccent">{Number(pm.api_mem_mb || 0).toFixed(0)} MB</span>
          </div>
          <div className="h-32">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={metricHistory}>
                <XAxis dataKey="ts" hide />
                <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                <Line type="monotone" dataKey="api_mem_mb" stroke="var(--violet)" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="queue_depth" stroke="var(--critical)" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Clusters Summary Table */}
      <div className="rounded-xl bg-panel border border-borderCol overflow-hidden">
        <div className="px-4 py-3 border-b border-borderCol flex items-center justify-between">
          <div className="text-xs font-semibold uppercase tracking-wider text-txt">Clusters Overview</div>
          <button onClick={() => onNavigate('infra')} className="text-xs text-violetAccent hover:underline flex items-center gap-1">
            Open Infrastructure Explorer <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-panelAlt text-muted font-mono">
              <tr>
                <th className="px-4 py-2">Cluster</th>
                <th className="px-4 py-2">Namespaces</th>
                <th className="px-4 py-2">Services</th>
                <th className="px-4 py-2">Containers</th>
                <th className="px-4 py-2">CPU %</th>
                <th className="px-4 py-2">Mem %</th>
                <th className="px-4 py-2">p95 Trend</th>
                <th className="px-4 py-2">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderCol font-mono">
              {snapshot.clusters.map((cl) => {
                const scopedNamespaces =
                  envFilter === 'prod'
                    ? ['sentinel-prod']
                    : envFilter === 'twin'
                    ? ['sentinel-twin']
                    : cl.namespaces;
                const scopedCount = prodContainers.length;
                const scopedCpu =
                  prodContainers.length > 0
                    ? (prodContainers.reduce((a, c) => a + c.cpu_pct, 0) / prodContainers.length).toFixed(1)
                    : cl.cpu_pct;
                const scopedMem =
                  prodContainers.length > 0
                    ? (prodContainers.reduce((a, c) => a + c.mem_pct, 0) / prodContainers.length).toFixed(1)
                    : cl.mem_pct;
                return (
                <tr key={cl.name} className="hover:bg-panelAlt/40 cursor-pointer" onClick={() => onNavigate('cluster-map')}>
                  <td className="px-4 py-2.5 font-semibold text-txt">{cl.name}</td>
                  <td className="px-4 py-2.5 text-muted">{scopedNamespaces.join(', ')}</td>
                  <td className="px-4 py-2.5 text-txt">{cl.services}</td>
                  <td className="px-4 py-2.5 text-txt">{scopedCount}</td>
                  <td className="px-4 py-2.5 text-txt">{scopedCpu}%</td>
                  <td className="px-4 py-2.5 text-txt">{scopedMem}%</td>
                  <td className="px-4 py-2 w-32 h-9">
                    <ResponsiveContainer width="100%" height={28}>
                      <LineChart data={metricHistory.slice(-20)}>
                        <Line type="monotone" dataKey="p95_ms" stroke="var(--cyan)" dot={false} strokeWidth={1.5} />
                      </LineChart>
                    </ResponsiveContainer>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`px-2 py-0.5 rounded text-[11px] ${cl.status === 'healthy' ? 'bg-healthy/15 text-healthy' : 'bg-degraded/15 text-degraded'}`}>
                      {cl.status}
                    </span>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mini Cluster Map + Active Incident & Autonomy */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8">
          <div className="flex items-center justify-between mb-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-txt">Live Cluster Map (Prod vs Twin)</div>
            <button onClick={() => onNavigate('cluster-map')} className="text-xs text-violetAccent hover:underline flex items-center gap-1">
              Full Cluster Map <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <ClusterMapView snapshot={snapshot} envFilter={envFilter} onSelectContainer={onSelectContainer} compact />
        </div>

        <div className="xl:col-span-4 space-y-4">
          <div
            onClick={() => activeInc && onSelectIncident(activeInc.incident_id)}
            className="p-4 rounded-xl bg-panel border border-borderCol space-y-2.5 cursor-pointer hover:border-violetAccent"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-txt">Latest Incident</span>
              <span className="text-xs text-violetAccent">Inspect -&gt;</span>
            </div>
            {activeInc ? (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between font-mono">
                  <span className="font-semibold text-cyanGlow">{activeInc.incident_id} ({activeInc.priority})</span>
                  <span className="px-2 py-0.5 rounded bg-violetAccent/20 text-violetAccent">{activeInc.state}</span>
                </div>
                <div className="text-txt">{activeInc.diagnosis?.what_happened || activeInc.grouping_reason}</div>
                <div className="text-muted">{activeInc.diagnosis?.why_it_happened}</div>
                <div className="flex items-center justify-between pt-2 border-t border-borderCol font-mono text-[11px]">
                  <span>Conf: {(activeInc.effective_confidence * 100).toFixed(0)}%</span>
                  <span>Durability: <strong className="text-txt">{activeInc.durability}</strong></span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-muted py-3">No active incidents. All services nominal.</div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-txt flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-healthy" /> Earned Autonomy (F5)
              </span>
              <button onClick={() => onNavigate('ledger')} className="text-xs text-violetAccent hover:underline">Trust Table</button>
            </div>
            {f5Trust ? (
              <div className="space-y-2 text-xs font-mono">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 rounded bg-panelAlt"><div className="text-muted text-[10px]">Posterior Mean</div><div className="text-sm font-bold text-txt">{f5Trust.posterior_mean.toFixed(3)}</div></div>
                  <div className="p-2 rounded bg-panelAlt"><div className="text-muted text-[10px]">5% CI Lower (≥0.60)</div><div className={`text-sm font-bold ${f5Trust.ci_lower_5pct >= 0.6 ? 'text-healthy' : 'text-degraded'}`}>{f5Trust.ci_lower_5pct.toFixed(3)}</div></div>
                  <div className="p-2 rounded bg-panelAlt"><div className="text-muted text-[10px]">Clean Runs (n_eff)</div><div className="text-sm font-bold text-txt">{f5Trust.success_count} ({f5Trust.n_eff.toFixed(1)})</div></div>
                  <div className="p-2 rounded bg-panelAlt"><div className="text-muted text-[10px]">Budget Left</div><div className="text-sm font-bold text-txt">{f5Trust.budget_hour_remaining}/hr · {f5Trust.budget_day_remaining}/day</div></div>
                </div>
                <div className="text-[11px] text-muted font-sans">
                  {f5Trust.ci_lower_5pct >= 0.6
                    ? 'Threshold met: next verified low-risk F5 heals autonomously.'
                    : 'Below 0.60 CI gate: 1 more verified success earns autonomy.'}
                </div>
              </div>
            ) : (
              <div className="text-xs text-muted">Prior Beta(1,1) active.</div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-txt">Recent Executor Audit</div>
            <div className="space-y-1.5 text-xs font-mono max-h-36 overflow-y-auto">
              {snapshot.audit.slice(-5).reverse().map((a) => (
                <div key={a.audit_id} className="p-2 rounded bg-panelAlt/60 flex items-center justify-between gap-2">
                  <span className="truncate text-txt">{a.action} ({a.service})</span>
                  <span className={a.status === 'executed' ? 'text-healthy' : a.status === 'rolled_back' ? 'text-degraded' : 'text-critical'}>
                    {a.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
