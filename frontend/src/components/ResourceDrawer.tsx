import React, { useMemo, useState } from 'react';
import { X, RefreshCw, ExternalLink, Search, ArrowUpRight, Copy, Check } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { ContainerInfo, SentinelSnapshot } from '../types/sentinel';

interface Props {
  container: (ContainerInfo & Record<string, any>) | null;
  snapshot: SentinelSnapshot | null;
  onClose: () => void;
  onJumpToIncident: (incId: string) => void;
  onFilterServiceDashboard: (service: string) => void;
  onJumpToReplicaSets?: (deploymentName: string) => void;
}

type TabKey = 'yaml' | 'logs' | 'metrics' | 'processes' | 'network' | 'traces' | 'events';

export const ResourceDrawer: React.FC<Props> = ({
  container,
  snapshot,
  onClose,
  onJumpToIncident,
  onFilterServiceDashboard,
  onJumpToReplicaSets,
}) => {
  const [tab, setTab] = useState<TabKey>('yaml');
  const [logFilter, setLogFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'ERROR' | 'WARN' | 'INFO'>('ALL');
  const [yamlJump, setYamlJump] = useState('status');
  const [activeOutline, setActiveOutline] = useState('status');
  const [copiedYaml, setCopiedYaml] = useState(false);

  const isDeployment = Boolean(container?.drawer_kind === 'deployment');

  const yamlLines = useMemo(() => {
    if (!container || !snapshot) return [];
    const k8sLabels = container.k8s_labels || container.labels || {};
    const readyOk = container.health === 'healthy' && container.status === 'running';
    return [
      `metadata:`,
      `  name: ${isDeployment ? container.name : (container.pod_name || container.name)}`,
      `  namespace: ${container.namespace}`,
      `  selfLink: /api/v1/namespaces/${container.namespace}/${isDeployment ? 'deployments' : 'pods'}/${container.pod_name || container.name}`,
      `  uid: ${container.id}-f504495-28da-4e99`,
      `  creationTimestamp: "${snapshot.ts || '2026-12-05T14:00:00Z'}"`,
      `  labels:`,
      ...Object.entries(k8sLabels).map(([k, v]) => `    ${k}: ${v}`),
      `  annotations:`,
      `    healy.ops.io/config.seen: "${snapshot.ts || 'live'}"`,
      `    healy.ops.io/logs: |`,
      `      [{"source": "${container.service}", "tier": "${container.tier || 'app'}"}]`,
      `spec:`,
      `  nodeName: ${container.node || 'sentinel-node-prod-01'}`,
      `  restartPolicy: Always`,
      `  priority: 0`,
      `  enableServiceLinks: true`,
      `  volumes:`,
      `    - name: state-${container.namespace}`,
      `      hostPath: ./state/${container.namespace === 'sentinel-twin' ? 'twin' : 'prod'}`,
      `  containers:`,
      `    - name: ${container.name}`,
      `      image: ${container.short_image || `sentinel-${container.service}:${container.image_tag || 'v1'}`}`,
      `      resources:`,
      `        limits:`,
      `          cpu: "${container.cpu_limit || 100}%"`,
      `          memory: "${container.mem_limit_mb || 256}Mi"`,
      `status:`,
      `  phase: ${container.pod_status || container.status || 'Running'}`,
      `  conditions:`,
      `    - type: Initialized`,
      `      status: "True"`,
      `      lastTransitionTime: "${snapshot.ts || '2026-12-05T14:00:00Z'}"`,
      `    - type: Ready`,
      `      status: "${readyOk ? 'True' : 'False'}"`,
      `      reason: ${readyOk ? 'ContainersReady' : 'ContainersNotReady'}`,
      `      message: "${readyOk ? 'All containers ready' : `containers with unready status: [${container.service}]`}"`,
      `    - type: ContainersReady`,
      `      status: "${readyOk ? 'True' : 'False'}"`,
      `      reason: ${readyOk ? 'ContainersReady' : 'ContainersNotReady'}`,
      `    - type: PodScheduled`,
      `      status: "True"`,
      `  hostIP: ${container.ip || '10.244.16.76'}`,
    ];
  }, [container, snapshot?.ts, isDeployment]);

  if (!container || !snapshot) return null;

  const podStatus = String(container.pod_status || container.status || 'Running');
  const isBad = podStatus.toLowerCase() !== 'running' && podStatus.toLowerCase() !== 'up' && podStatus.toLowerCase() !== 'healthy';
  const svcLogs = snapshot.evidence.logs.filter(
    (l) =>
      l.service === container.service &&
      (levelFilter === 'ALL' || String(l.data?.level).toUpperCase() === levelFilter) &&
      (!logFilter || JSON.stringify(l.data).toLowerCase().includes(logFilter.toLowerCase()) || l.id.includes(logFilter))
  );
  const svcEvents = snapshot.evidence.events.filter((e) => e.service === container.service);
  const svcSpans = (snapshot.inventory?.spans || []).filter((sp: any) => sp.service === container.service || !sp.service);

  const outlineSections = [
    { group: 'Metadata', items: ['name', 'namespace', 'uid', 'labels', 'annotations'] },
    { group: 'Spec', items: ['volumes', 'containers', 'restartPolicy', 'priority'] },
    { group: 'Status', items: ['status', 'phase', 'conditions', 'hostIP'] },
  ];

  const copyYaml = () => {
    navigator.clipboard?.writeText(yamlLines.join('\n')).catch(() => {});
    setCopiedYaml(true);
    setTimeout(() => setCopiedYaml(false), 1500);
  };

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-4xl bg-panel border-l border-borderCol shadow-2xl flex flex-col">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-borderCol flex flex-wrap items-center justify-between gap-2 bg-panelAlt/60">
        <div className="flex items-center gap-2.5 flex-wrap">
          {isDeployment ? (
            <>
              <span className="text-xs font-mono text-muted">DEPLOYMENT</span>
              <span className="font-mono text-sm font-bold text-txt">{container.name}</span>
              <span className="text-xs font-mono text-healthy flex items-center gap-1">
                <RefreshCw className="w-3 h-3" /> {container.unavailable > 0 ? 'Rollout in progress...' : 'Healthy'}
              </span>
            </>
          ) : (
            <>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold uppercase ${
                  isBad
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                }`}
              >
                {podStatus}
              </span>
              <span className="text-xs font-mono text-muted">POD</span>
              <span className="font-mono text-sm font-bold text-txt">{container.pod_name || container.name}</span>
            </>
          )}
          {container.namespace === 'sentinel-twin' && (
            <span
              className="text-[10px] px-2 py-0.5 rounded font-mono border border-cyanGlow/40"
              style={{ backgroundColor: 'var(--twin-badge-bg)', color: 'var(--twin-badge-text)' }}
            >
              TWIN ISOLATED
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {container.incident_id && (
            <button
              onClick={() => onJumpToIncident(container.incident_id!)}
              className="px-2.5 py-1 rounded bg-violetAccent text-white text-xs font-medium flex items-center gap-1 hover:opacity-90"
            >
              Open {container.incident_id} <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => setTab('traces')}
            className="px-2.5 py-1 rounded bg-panel border border-borderCol text-xs text-txt hover:border-violetAccent flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
          <button
            onClick={() => onFilterServiceDashboard(container.service)}
            className="px-2.5 py-1 rounded bg-panel border border-borderCol text-xs text-txt hover:border-violetAccent flex items-center gap-1"
          >
            {isDeployment ? 'View Deployments Dashboard' : 'View Pods Dashboard'} <ExternalLink className="w-3 h-3" />
          </button>
          <button onClick={onClose} className="p-1.5 rounded hover:bg-panelAlt text-muted hover:text-txt" aria-label="Close panel">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Metadata Strip */}
      {isDeployment ? (
        <div className="px-5 py-3 border-b border-borderCol bg-panel grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono">
          <div><div className="text-[10px] text-muted">READY</div><div className="text-txt font-semibold mt-0.5">{container.current_desired || '1 / 1'}</div></div>
          <div><div className="text-[10px] text-muted">UP TO DATE</div><div className="text-txt font-semibold mt-0.5">{container.up_to_date ?? 1}</div></div>
          <div><div className="text-[10px] text-muted">AVAILABLE</div><div className="text-healthy font-semibold mt-0.5">{container.available ?? 1}</div></div>
          <div><div className="text-[10px] text-muted">AGE</div><div className="text-txt font-semibold mt-0.5">{container.age || '2 hours'}</div></div>
          <div><div className="text-[10px] text-muted">SELECTOR</div><div className="text-muted mt-0.5">service={container.service}</div></div>
        </div>
      ) : (
        <div className="px-5 py-3 border-b border-borderCol bg-panel grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-3 text-xs font-mono">
          <div><div className="text-[10px] text-muted">READY</div><div className="text-txt font-semibold mt-0.5">{container.ready || '1 / 1'}</div></div>
          <div><div className="text-[10px] text-muted">RESTARTS</div><div className={`font-semibold mt-0.5 ${container.restarts > 0 ? 'text-critical' : 'text-txt'}`}>{container.restarts}</div></div>
          <div><div className="text-[10px] text-muted">AGE</div><div className="text-txt font-semibold mt-0.5">{container.age || '2 hours'}</div></div>
          <div><div className="text-[10px] text-muted">IP</div><div className="text-txt font-semibold mt-0.5">{container.ip || '10.244.16.76'}</div></div>
          <div><div className="text-[10px] text-muted">NODE</div><div className="text-[#0B66C3] dark:text-cyanGlow truncate mt-0.5">{container.node || 'sentinel-node-prod-01'}</div></div>
          <div><div className="text-[10px] text-muted">NAMESPACE</div><div className="text-[#0B66C3] dark:text-cyanGlow mt-0.5">{container.namespace}</div></div>
          <div><div className="text-[10px] text-muted">QOS</div><div className="text-txt font-semibold mt-0.5">{container.qos || 'Burstable'}</div></div>
        </div>
      )}

      {/* TAGS & LABELS */}
      <div className="px-5 py-2.5 border-b border-borderCol bg-panel space-y-1.5 text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted font-semibold mr-1">TAGS</span>
          <span className="px-1.5 py-0.5 rounded bg-panelAlt border border-borderCol text-txt">kube_cluster_name:{container.cluster || 'sentinel-prod-aks'}</span>
          <span className="px-1.5 py-0.5 rounded bg-panelAlt border border-borderCol text-txt">kube_namespace:{container.namespace}</span>
          <span className="px-1.5 py-0.5 rounded bg-panelAlt border border-borderCol text-txt">service:{container.service}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted font-semibold mr-1">KUBERNETES LABELS</span>
          {Object.entries(container.k8s_labels || container.labels || {}).map(([k, v]) => (
            <span key={k} className="px-1.5 py-0.5 rounded bg-[#326CE5]/12 text-[#1D4ED8] dark:text-sky-300">
              {k}:{String(v)}
            </span>
          ))}
        </div>
      </div>

      {/* Embedded REPLICA SETS (Deployment mode, Image 5 & 9) OR CONTAINERS (Pod mode, Image 8) */}
      {isDeployment && container.replica_sets ? (
        <div className="px-5 py-2.5 border-b border-borderCol bg-panelAlt/40 overflow-x-auto">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] font-semibold text-muted uppercase">Replica Sets (Showing 1–{container.replica_sets.length})</span>
            {onJumpToReplicaSets && (
              <button
                onClick={() => onJumpToReplicaSets(container.name)}
                className="text-[11px] text-[#0B66C3] dark:text-cyanGlow hover:underline"
              >
                View on replica sets page
              </button>
            )}
          </div>
          <table className="w-full text-left text-xs font-mono">
            <thead className="text-[10px] text-muted border-b border-borderCol">
              <tr>
                <th className="py-1 pr-3">REPLICA SET NAME</th>
                <th className="py-1 pr-3">CURRENT/DESIRED</th>
                <th className="py-1 pr-3">READY</th>
                <th className="py-1 pr-3">AVAILABLE</th>
                <th className="py-1">AGE</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderCol">
              {container.replica_sets.map((rs: any) => (
                <tr key={rs.name}>
                  <td className="py-1.5 pr-3 text-txt flex items-center gap-2">
                    <span>{rs.name}</span>
                    {rs.outdated && <span className="px-1.5 py-0.5 rounded bg-panelAlt border border-borderCol text-muted text-[10px]">outdated</span>}
                  </td>
                  <td className="py-1.5 pr-3 text-txt">{rs.current_desired}</td>
                  <td className="py-1.5 pr-3 text-txt">{rs.ready}</td>
                  <td className="py-1.5 pr-3 text-txt">{rs.available}</td>
                  <td className="py-1.5 text-muted">{rs.age}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="px-5 py-2.5 border-b border-borderCol bg-panelAlt/40 overflow-x-auto">
          <div className="text-[10px] font-semibold text-muted uppercase mb-1.5">Containers</div>
          <table className="w-full text-left text-xs font-mono">
            <thead className="text-[10px] text-muted border-b border-borderCol">
              <tr>
                <th className="py-1 pr-3">STATUS</th>
                <th className="py-1 pr-3">READY</th>
                <th className="py-1 pr-3">NAME</th>
                <th className="py-1 pr-3">CPU</th>
                <th className="py-1 pr-3">RSS MEMORY</th>
                <th className="py-1 pr-3">START</th>
                <th className="py-1">RESTARTS</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="py-1.5 pr-3">
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${isBad ? 'bg-rose-500/15 text-rose-500' : 'bg-emerald-500/15 text-emerald-500'}`}>
                    {container.status || 'running'}
                  </span>
                </td>
                <td className="py-1.5 pr-3 text-txt">{container.health === 'healthy' ? 'TRUE' : 'FALSE'}</td>
                <td className="py-1.5 pr-3 text-txt font-semibold">{container.name}</td>
                <td className="py-1.5 pr-3 text-txt">{Number(container.cpu_pct || 0).toFixed(1)}%</td>
                <td className="py-1.5 pr-3 text-txt">{Number(container.mem_mb || 0).toFixed(0)} MB</td>
                <td className="py-1.5 pr-3 text-muted">{container.age || '8 mins'}</td>
                <td className="py-1.5 text-txt">{container.restarts ?? 0}.0</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* 7 Detail Tabs */}
      <div className="px-5 border-b border-borderCol flex gap-1 overflow-x-auto bg-panel">
        {(['yaml', 'logs', 'metrics', 'processes', 'network', 'traces', 'events'] as TabKey[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-2 text-xs font-semibold uppercase border-b-2 transition-colors ${
              tab === t ? 'border-[#0B66C3] dark:border-cyanGlow text-txt' : 'border-transparent text-muted hover:text-txt'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5">
        {tab === 'yaml' && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-9 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <input
                  value={yamlJump}
                  onChange={(e) => setYamlJump(e.target.value)}
                  placeholder="Filter or jump to field in YAML..."
                  className="flex-1 px-3 py-1 rounded bg-panelAlt border border-borderCol text-xs font-mono text-txt"
                />
                <button
                  onClick={copyYaml}
                  className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-xs font-mono text-txt flex items-center gap-1"
                >
                  {copiedYaml ? <Check className="w-3 h-3 text-healthy" /> : <Copy className="w-3 h-3" />}
                  {copiedYaml ? 'Copied' : 'Copy YAML'}
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-codeBg border border-borderCol text-xs font-mono overflow-x-auto leading-relaxed">
                {yamlLines.map((line, i) => {
                  const isStatusSection = activeOutline === 'status' && i >= yamlLines.findIndex((l) => l.startsWith('status:'));
                  const hit = yamlJump && line.toLowerCase().includes(yamlJump.toLowerCase());
                  return (
                    <div
                      key={i}
                      className={
                        isStatusSection
                          ? 'bg-amber-500/12 text-txt px-1'
                          : hit
                          ? 'bg-cyanGlow/20 text-cyanGlow px-1 rounded font-semibold'
                          : 'text-txt'
                      }
                    >
                      <span className="text-muted select-none mr-3">{String(i + 1).padStart(2, '0')}</span>
                      {line}
                    </div>
                  );
                })}
              </pre>
            </div>

            {/* Right Outline Tree Sidebar (Sticky while scrolling YAML) */}
            <div className="md:col-span-3 md:sticky md:top-0 md:self-start max-h-[calc(100vh-220px)] overflow-y-auto p-3 rounded-lg bg-panelAlt/50 border border-borderCol space-y-3 h-fit text-xs font-mono">
              {outlineSections.map((sec) => (
                <div key={sec.group}>
                  <div className="font-bold text-txt mb-1">{sec.group}</div>
                  <div className="space-y-0.5 pl-2 border-l border-borderCol">
                    {sec.items.map((item) => {
                      const active = activeOutline === item;
                      return (
                        <button
                          key={item}
                          onClick={() => {
                            setActiveOutline(item);
                            setYamlJump(item);
                          }}
                          className={`block w-full text-left px-2 py-1 rounded ${
                            active ? 'bg-[#0B66C3] text-white font-semibold' : 'text-muted hover:text-txt'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'logs' && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 items-center">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted" />
                <input
                  value={logFilter}
                  onChange={(e) => setLogFilter(e.target.value)}
                  placeholder="Filter logs or l_ id..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded bg-panelAlt border border-borderCol text-txt"
                />
              </div>
              {(['ALL', 'ERROR', 'WARN', 'INFO'] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setLevelFilter(lvl)}
                  className={`px-2 py-1 text-[11px] rounded border font-mono ${
                    levelFilter === lvl ? 'bg-violetAccent/20 border-violetAccent text-txt' : 'border-borderCol text-muted'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
            <div className="space-y-1.5 font-mono text-xs">
              {svcLogs.length === 0 && <div className="text-muted text-xs py-4">No matching log lines for {container.service}.</div>}
              {svcLogs.slice(-30).reverse().map((l) => (
                <div key={l.id} className="p-2.5 rounded bg-panelAlt/60 border border-borderCol flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="px-1.5 py-0.5 rounded bg-cyanGlow/15 text-cyanGlow">{l.id}</span>
                    <span className={l.data?.level === 'ERROR' ? 'text-critical font-semibold' : l.data?.level === 'WARN' ? 'text-degraded' : 'text-healthy'}>
                      {l.data?.level || 'INFO'}
                    </span>
                    <span className="text-muted">trace:{l.data?.trace_id}</span>
                  </div>
                  <div className="text-txt break-all">{l.data?.message}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'metrics' && (
          <div className="p-4 rounded-lg bg-panelAlt/50 border border-borderCol">
            <div className="text-xs font-semibold mb-2 text-txt">Latency p95 (ms) vs SLO Threshold</div>
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={snapshot.metric_history}>
                  <XAxis dataKey="ts" hide />
                  <YAxis width={36} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                  <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                  <ReferenceLine y={120} stroke="var(--degraded)" strokeDasharray="3 3" />
                  <Line type="monotone" dataKey="p95_ms" stroke="var(--cyan)" dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {tab === 'processes' && (
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-panelAlt text-muted">
              <tr>
                <th className="px-3 py-2">PID</th>
                <th className="px-3 py-2">USER</th>
                <th className="px-3 py-2">CPU %</th>
                <th className="px-3 py-2">RSS</th>
                <th className="px-3 py-2">COMMAND</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderCol">
              {(container.processes || []).map((p: any) => (
                <tr key={p.pid}>
                  <td className="px-3 py-2 text-txt">{p.pid}</td>
                  <td className="px-3 py-2 text-muted">{p.user}</td>
                  <td className="px-3 py-2 text-txt">{p.cpu}%</td>
                  <td className="px-3 py-2 text-txt">{p.rss_mb} MB</td>
                  <td className="px-3 py-2 text-cyanGlow">{p.cmd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'network' && (
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-panelAlt text-muted">
              <tr>
                <th className="px-3 py-2">SOURCE</th>
                <th className="px-3 py-2">DESTINATION</th>
                <th className="px-3 py-2">PROTO / PORT</th>
                <th className="px-3 py-2">THROUGHPUT</th>
                <th className="px-3 py-2">RTT</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderCol">
              {(container.network_flows || []).map((n: any, i: number) => (
                <tr key={i}>
                  <td className="px-3 py-2 text-txt">{n.src}</td>
                  <td className="px-3 py-2 text-cyanGlow">{n.dst}</td>
                  <td className="px-3 py-2 text-muted">{n.proto}:{n.port}</td>
                  <td className="px-3 py-2 text-txt">{n.kbps} KB/s</td>
                  <td className="px-3 py-2 text-txt">{n.rtt_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'traces' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="font-semibold text-txt">{svcSpans.length} traces found for {container.service}</span>
              <span className="px-2 py-0.5 rounded bg-panelAlt border border-borderCol text-muted">15m Past 15 Minutes</span>
            </div>
            <div className="overflow-x-auto border border-borderCol rounded-lg">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-panelAlt text-muted text-[11px]">
                  <tr>
                    <th className="px-3 py-2">↓ DATE</th>
                    <th className="px-3 py-2">SERVICE</th>
                    <th className="px-3 py-2">RESOURCE</th>
                    <th className="px-3 py-2">DURATION</th>
                    <th className="px-3 py-2">METHOD</th>
                    <th className="px-3 py-2">STATUS</th>
                    <th className="px-3 py-2">CONTENT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderCol">
                  {svcSpans.slice(0, 12).map((sp: any) => (
                    <tr key={sp.id} className="hover:bg-panelAlt/40">
                      <td className="px-3 py-2 text-muted whitespace-nowrap">{sp.ts}</td>
                      <td className="px-3 py-2 text-txt font-semibold">{sp.service}</td>
                      <td className="px-3 py-2 text-txt">{sp.resource}</td>
                      <td className="px-3 py-2 text-txt">{sp.duration_ms} ms</td>
                      <td className="px-3 py-2 text-muted">{sp.method}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[11px] font-bold text-white ${
                            sp.status_code >= 500 ? 'bg-rose-500' : sp.status_code >= 300 ? 'bg-amber-500' : 'bg-emerald-500'
                          }`}
                        >
                          {sp.status_code}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-muted truncate max-w-[180px]">{JSON.stringify(sp.content)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'events' && (
          <div className="space-y-2">
            {svcEvents.length === 0 && <div className="text-muted text-xs">No state-change events recorded yet for {container.service}.</div>}
            {svcEvents.slice().reverse().map((ev) => (
              <div key={ev.id} className="p-3 rounded bg-panelAlt/60 border border-borderCol text-xs font-mono space-y-1">
                <div className="flex items-center justify-between">
                  <span className="px-1.5 py-0.5 rounded bg-violetAccent/20 text-violetAccent">{ev.id}</span>
                  <span className="text-muted">{ev.ts}</span>
                </div>
                <div className="text-txt">{JSON.stringify(ev.data)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
