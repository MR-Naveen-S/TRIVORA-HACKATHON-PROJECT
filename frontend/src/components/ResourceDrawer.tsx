import React, { useMemo, useState } from 'react';
import { X, GitBranch, Search, ArrowUpRight, Copy, Check } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { ContainerInfo, SentinelSnapshot } from '../types/sentinel';

interface Props {
  container: ContainerInfo | null;
  snapshot: SentinelSnapshot | null;
  onClose: () => void;
  onJumpToIncident: (incId: string) => void;
  onFilterServiceDashboard: (service: string) => void;
}

type TabKey = 'overview' | 'metrics' | 'logs' | 'events' | 'config' | 'related';

export const ResourceDrawer: React.FC<Props> = ({
  container,
  snapshot,
  onClose,
  onJumpToIncident,
  onFilterServiceDashboard,
}) => {
  const [tab, setTab] = useState<TabKey>('overview');
  const [logFilter, setLogFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'ERROR' | 'WARN' | 'INFO'>('ALL');
  const [yamlSearch, setYamlSearch] = useState('');
  const [copiedYaml, setCopiedYaml] = useState(false);

  const yamlLines = useMemo(() => {
    if (!container || !snapshot) return [];
    return [
      `apiVersion: sentinel.trivora.io/v2`,
      `kind: Pod`,
      `metadata:`,
      `  name: ${container.name}`,
      `  namespace: ${container.namespace}`,
      `  labels:`,
      `    service: ${container.service}`,
      `    tier: ${container.tier}`,
      `    managed: "true"`,
      `status:`,
      `  phase: ${container.status}`,
      `  health: ${container.health}`,
      `  restarts: ${container.restarts}`,
      `  uptimeSeconds: ${container.uptime_s}`,
      `spec:`,
      `  image: sentinel-${container.service}:${container.image_tag}`,
      `  replicas: ${container.replicas}`,
      `  limits:`,
      `    cpu: "${container.cpu_limit}%"`,
      `    memory: "${container.mem_limit_mb}Mi"`,
      `  env:`,
      `    NAMESPACE: ${container.namespace}`,
      `    SERVICE_TIER: ${container.tier}`,
      `    DB_POOL: "${snapshot.prod_metrics?.db_connections ?? 10}"`,
      `metrics:`,
      `  rps: ${container.rps}`,
      `  p95_ms: ${container.p95_ms}`,
      `  error_rate: ${container.error_rate}`,
    ];
  }, [container, snapshot?.prod_metrics]);

  if (!container || !snapshot) return null;

  const svcLogs = snapshot.evidence.logs.filter(
    (l) =>
      l.service === container.service &&
      (levelFilter === 'ALL' || String(l.data?.level).toUpperCase() === levelFilter) &&
      (!logFilter || JSON.stringify(l.data).toLowerCase().includes(logFilter.toLowerCase()) || l.id.includes(logFilter))
  );

  const svcEvents = snapshot.evidence.events.filter((e) => e.service === container.service);
  const relIncidents = snapshot.incidents.filter((i) => i.services.includes(container.service));

  const statusColor =
    container.health === 'healthy'
      ? 'bg-healthy/15 text-healthy border-healthy/40'
      : container.health === 'degraded'
      ? 'bg-degraded/15 text-degraded border-degraded/40'
      : 'bg-critical/15 text-critical border-critical/40';

  const copyYaml = () => {
    navigator.clipboard?.writeText(yamlLines.join('\n')).catch(() => {});
    setCopiedYaml(true);
    setTimeout(() => setCopiedYaml(false), 1500);
  };

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-2xl bg-panel border-l border-borderCol shadow-2xl flex flex-col">
      <div className="px-5 py-4 border-b border-borderCol flex items-start justify-between gap-3 bg-panelAlt/70">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-base font-semibold text-txt">{container.name}</span>
            <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${statusColor}`}>
              {container.status} / {container.health}
            </span>
            {container.namespace === 'sentinel-twin' && (
              <span
                className="text-[11px] px-2 py-0.5 rounded font-mono border border-cyanGlow/40"
                style={{ backgroundColor: 'var(--twin-badge-bg)', color: 'var(--twin-badge-text)' }}
              >
                TWIN ISOLATED
              </span>
            )}
          </div>
          <div className="text-xs text-muted mt-1 flex items-center gap-3 font-mono">
            <span>service:{container.service}</span>
            <span>namespace:{container.namespace}</span>
            <span>image:{container.image_tag}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => onFilterServiceDashboard(container.service)}
            className="px-2.5 py-1.5 rounded bg-panel border border-borderCol text-xs font-medium text-txt hover:border-violetAccent"
          >
            Filter Logs
          </button>
          {container.incident_id && (
            <button
              onClick={() => onJumpToIncident(container.incident_id!)}
              className="px-2.5 py-1.5 rounded bg-violetAccent text-white text-xs font-medium flex items-center gap-1 hover:opacity-90"
            >
              Open {container.incident_id} <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button onClick={onClose} className="p-1.5 rounded hover:bg-panelAlt text-muted hover:text-txt" aria-label="Close panel">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="px-5 border-b border-borderCol flex gap-1 overflow-x-auto bg-panel">
        {(['overview', 'metrics', 'logs', 'events', 'config', 'related'] as TabKey[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-2.5 text-xs font-medium capitalize border-b-2 transition-colors ${
              tab === t ? 'border-violetAccent text-txt' : 'border-transparent text-muted hover:text-txt'
            }`}
          >
            {t === 'config' ? 'Config (YAML)' : t}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {tab === 'overview' && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
                <div className="text-[11px] text-muted">CPU Usage</div>
                <div className="text-lg font-semibold tabular-nums mt-0.5 text-txt">{container.cpu_pct.toFixed(1)}%</div>
                <div className="text-[11px] text-muted">limit {container.cpu_limit}%</div>
              </div>
              <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
                <div className="text-[11px] text-muted">Memory</div>
                <div className="text-lg font-semibold tabular-nums mt-0.5 text-txt">{container.mem_mb.toFixed(0)} MB</div>
                <div className="text-[11px] text-muted">{container.mem_pct}% of {container.mem_limit_mb} MB</div>
              </div>
              <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
                <div className="text-[11px] text-muted">Latency p95</div>
                <div className="text-lg font-semibold tabular-nums mt-0.5 text-txt">{container.p95_ms.toFixed(1)} ms</div>
                <div className="text-[11px] text-muted">RPS {container.rps.toFixed(1)}</div>
              </div>
              <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
                <div className="text-[11px] text-muted">Error / Restarts</div>
                <div className="text-lg font-semibold tabular-nums mt-0.5 text-txt">{(container.error_rate * 100).toFixed(2)}%</div>
                <div className="text-[11px] text-muted">{container.restarts} restarts</div>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-panelAlt/60 border border-borderCol space-y-2">
              <div className="text-xs font-semibold text-txt">Labels &amp; Topology Tags</div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(container.labels || {}).map(([k, v]) => (
                  <span key={k} className="text-xs font-mono px-2 py-0.5 rounded bg-panel border border-borderCol text-muted">
                    {k}: <span className="text-txt">{v}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-lg bg-panelAlt/60 border border-borderCol space-y-2">
              <div className="text-xs font-semibold text-txt flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-violetAccent" /> Upstream / Downstream Dependencies
              </div>
              <div className="text-xs text-muted space-y-1 font-mono">
                {snapshot.depmap.edges
                  .filter((e) => e.from === container.service || e.to === container.service)
                  .map((e, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="text-txt">{e.from}</span>
                      <span className="text-violetAccent">-&gt;</span>
                      <span className="text-txt">{e.to}</span>
                    </div>
                  ))}
              </div>
            </div>
          </>
        )}

        {tab === 'metrics' && (
          <div className="space-y-4">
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
            <div className="p-4 rounded-lg bg-panelAlt/50 border border-borderCol">
              <div className="text-xs font-semibold mb-2 text-txt">API Memory (MB) &amp; Queue Depth</div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={snapshot.metric_history}>
                    <XAxis dataKey="ts" hide />
                    <YAxis width={36} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                    <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                    <Line type="monotone" dataKey="api_mem_mb" stroke="var(--violet)" dot={false} strokeWidth={2} />
                    <Line type="monotone" dataKey="queue_depth" stroke="var(--critical)" dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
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
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded bg-panelAlt border border-borderCol text-txt focus:outline-none focus:border-violetAccent"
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

        {tab === 'config' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={yamlSearch}
                onChange={(e) => setYamlSearch(e.target.value)}
                placeholder="Search YAML fields..."
                className="flex-1 px-3 py-1.5 text-xs rounded bg-panelAlt border border-borderCol text-txt font-mono"
              />
              {['status', 'image', 'env', 'limits'].map((chip) => (
                <button
                  key={chip}
                  onClick={() => setYamlSearch(chip)}
                  className="px-2 py-1 text-[11px] font-mono rounded bg-panelAlt border border-borderCol text-cyanGlow hover:border-cyanGlow"
                >
                  {chip}
                </button>
              ))}
              <button
                onClick={copyYaml}
                className="px-2.5 py-1 text-[11px] font-mono rounded bg-panelAlt border border-borderCol text-txt flex items-center gap-1 hover:border-violetAccent"
              >
                {copiedYaml ? <Check className="w-3 h-3 text-healthy" /> : <Copy className="w-3 h-3" />}
                {copiedYaml ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="p-3 rounded-lg bg-codeBg border border-borderCol text-xs font-mono overflow-x-auto leading-relaxed">
              {yamlLines.map((line, i) => {
                const hit = yamlSearch && line.toLowerCase().includes(yamlSearch.toLowerCase());
                return (
                  <div key={i} className={hit ? 'bg-cyanGlow/20 text-cyanGlow px-1 rounded' : 'text-txt'}>
                    <span className="text-muted select-none mr-3">{String(i + 1).padStart(2, '0')}</span>
                    {line}
                  </div>
                );
              })}
            </pre>
          </div>
        )}

        {tab === 'related' && (
          <div className="space-y-2">
            {relIncidents.length === 0 && <div className="text-xs text-muted">No incidents have touched {container.service}.</div>}
            {relIncidents.map((inc) => (
              <div
                key={inc.incident_id}
                onClick={() => onJumpToIncident(inc.incident_id)}
                className="p-3 rounded-lg bg-panelAlt border border-borderCol hover:border-violetAccent cursor-pointer flex items-center justify-between"
              >
                <div>
                  <div className="text-xs font-mono font-semibold text-txt">
                    {inc.incident_id} · {inc.priority} · {inc.state}
                  </div>
                  <div className="text-xs text-muted mt-0.5">{inc.diagnosis?.what_happened || inc.grouping_reason}</div>
                </div>
                <ArrowUpRight className="w-4 h-4 text-violetAccent" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
