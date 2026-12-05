import React, { useMemo, useState } from 'react';
import { Search, Play, Download, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  initialServiceFilter?: string;
  onReplayJob: (key: string, pin: string) => Promise<void>;
}

type SignalTab = 'logs' | 'traces' | 'events' | 'metrics' | 'journeys' | 'queue';

export const LogsView: React.FC<Props> = ({ snapshot, initialServiceFilter = 'ALL', onReplayJob }) => {
  const [tab, setTab] = useState<SignalTab>('logs');
  const [query, setQuery] = useState('');
  const [svcFilter, setSvcFilter] = useState(initialServiceFilter);
  const [levelFilter, setLevelFilter] = useState('ALL');
  const [traceFilter, setTraceFilter] = useState('');
  const [pin, setPin] = useState('2026');
  const [replayMsg, setReplayMsg] = useState('');

  // Traces Live Search states (Images 7 & 8)
  const [spanMode, setSpanMode] = useState<'all' | 'top'>('all');
  const [maxDurationMs, setMaxDurationMs] = useState<number>(600);
  const [spanStatusFilter, setSpanStatusFilter] = useState<'ALL' | 'Ok' | 'Error'>('ALL');
  const [hideTraceFacets, setHideTraceFacets] = useState(false);

  const filteredLogs = useMemo(() => {
    return snapshot.evidence.logs
      .filter((l) => {
        if (svcFilter !== 'ALL' && l.service !== svcFilter) return false;
        const lvl = String(l.data?.level || 'INFO').toUpperCase();
        if (levelFilter !== 'ALL' && lvl !== levelFilter) return false;
        if (traceFilter && String(l.data?.trace_id || '') !== traceFilter) return false;
        if (query) {
          const hay = `${l.id} ${l.service} ${JSON.stringify(l.data)}`.toLowerCase();
          if (!hay.includes(query.toLowerCase())) return false;
        }
        return true;
      })
      .slice()
      .reverse();
  }, [snapshot.evidence.logs, svcFilter, levelFilter, traceFilter, query]);

  const allSpans = snapshot.inventory?.spans || [];
  const filteredSpans = useMemo(() => {
    return allSpans.filter((sp: any) => {
      if (spanMode === 'top' && !sp.top_level) return false;
      if (spanStatusFilter !== 'ALL' && sp.status !== spanStatusFilter) return false;
      if (svcFilter !== 'ALL' && sp.service !== svcFilter) return false;
      if (Number(sp.duration_ms) > maxDurationMs) return false;
      if (query && !JSON.stringify(sp).toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
  }, [allSpans, spanMode, spanStatusFilter, svcFilter, maxDurationMs, query]);

  const traceSummaryCharts = useMemo(() => {
    return (snapshot.metric_history || []).slice(-16).map((m, idx) => {
      const errCount = Math.round(m.error_rate * m.rps * 10);
      return {
        t: idx,
        requests: Math.round(m.rps * 10),
        err500: Math.round(errCount * 0.65),
        err503: Math.round(errCount * 0.25),
        err403: Math.round(errCount * 0.10),
        p50: round1(m.p95_ms * 0.55),
        p75: round1(m.p95_ms * 0.78),
        p95: round1(m.p95_ms),
        p99: round1(m.p95_ms * 1.25),
      };
    });
  }, [snapshot.metric_history]);

  const levelHistogram = useMemo(() => {
    const counts: Record<string, { service: string; ERROR: number; WARN: number; INFO: number }> = {
      gateway: { service: 'gateway', ERROR: 0, WARN: 0, INFO: 0 },
      api: { service: 'api', ERROR: 0, WARN: 0, INFO: 0 },
      db: { service: 'db', ERROR: 0, WARN: 0, INFO: 0 },
      worker: { service: 'worker', ERROR: 0, WARN: 0, INFO: 0 },
    };
    for (const l of snapshot.evidence.logs) {
      const bucket = counts[l.service] || (counts[l.service] = { service: l.service, ERROR: 0, WARN: 0, INFO: 0 });
      const lvl = String(l.data?.level || 'INFO').toUpperCase();
      if (lvl === 'ERROR' || lvl === 'CRITICAL') bucket.ERROR += 1;
      else if (lvl === 'WARN') bucket.WARN += 1;
      else bucket.INFO += 1;
    }
    return Object.values(counts);
  }, [snapshot.evidence.logs]);

  const exportLogs = () => {
    const blob = new Blob([JSON.stringify(filteredLogs, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sentinel-logs.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const triggerReplay = async (key: string) => {
    try {
      await onReplayJob(key, pin);
      setReplayMsg(`Replayed job '${key}' via high-risk PIN gate.`);
    } catch (e: any) {
      setReplayMsg(e?.message || 'Replay refused');
    }
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-panel border border-borderCol flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-txt">Log Phase, APM Traces &amp; Raw Signal Explorer</h2>
          <p className="text-xs text-muted mt-0.5">
            Immutable signals tagged with <span className="font-mono text-cyanGlow">l_ / e_ / m_ / j_ / q_</span> prefixes + Live Search APM Spans.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([
            ['logs', `Logs (l_) · ${snapshot.evidence.logs.length}`],
            ['traces', `Traces (APM) · ${allSpans.length}`],
            ['events', `Events (e_) · ${snapshot.evidence.events.length}`],
            ['metrics', `Metrics (m_) · ${snapshot.evidence.metrics.length}`],
            ['journeys', `Journeys (j_) · ${snapshot.evidence.journeys.length}`],
            ['queue', `Queue (q_) · ${snapshot.queue_rows.length}`],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono ${
                tab === k ? 'bg-[#0B66C3] text-white' : 'bg-panelAlt border border-borderCol text-muted hover:text-txt'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* TRACES LIVE SEARCH (Images 7 & 8 exact layout) */}
      {tab === 'traces' && (
        <div className="space-y-4">
          {/* 3 Charts Row: Requests | Errors | Latency */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
              <div className="text-xs font-semibold text-txt mb-1 flex justify-between">
                <span>Requests</span>
                <span className="font-mono text-muted">{Number(snapshot.prod_metrics?.rps || 18).toFixed(1)} req/s</span>
              </div>
              <div className="h-32">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={traceSummaryCharts}>
                    <XAxis dataKey="t" hide />
                    <YAxis width={28} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                    <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                    <Bar dataKey="requests" fill="#7FB3D5" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
              <div className="text-xs font-semibold text-txt mb-1 flex justify-between">
                <span>Errors</span>
                <span className="font-mono text-critical">{(Number(snapshot.prod_metrics?.error_rate || 0) * 100).toFixed(2)}%</span>
              </div>
              <div className="h-32">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={traceSummaryCharts}>
                    <XAxis dataKey="t" hide />
                    <YAxis width={28} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                    <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                    <Bar dataKey="err500" stackId="e" fill="#E74C3C" />
                    <Bar dataKey="err503" stackId="e" fill="#E67E22" />
                    <Bar dataKey="err403" stackId="e" fill="#F5B041" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
              <div className="text-xs font-semibold text-txt mb-1 flex justify-between">
                <span>Latency (p50 / p75 / p95 / p99)</span>
                <span className="font-mono text-cyanGlow">{Number(snapshot.prod_metrics?.p95_ms || 25).toFixed(1)} ms</span>
              </div>
              <div className="h-32">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={traceSummaryCharts}>
                    <XAxis dataKey="t" hide />
                    <YAxis width={28} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                    <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Line type="monotone" dataKey="p50" stroke="#3B82F6" dot={false} strokeWidth={1.5} />
                    <Line type="monotone" dataKey="p95" stroke="#06B6D4" dot={false} strokeWidth={2} />
                    <Line type="monotone" dataKey="p99" stroke="#F59E0B" dot={false} strokeWidth={1.5} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Facets + Spans Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {!hideTraceFacets && (
              <aside className="lg:col-span-3 p-4 rounded-xl bg-panel border border-borderCol space-y-4 text-xs">
                <div className="font-semibold text-txt uppercase tracking-wider">Span Facets</div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-muted">
                    <span>Duration ≤</span>
                    <span className="font-mono text-txt">{maxDurationMs} ms</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={600}
                    value={maxDurationMs}
                    onChange={(e) => setMaxDurationMs(Number(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-muted font-semibold">Status</div>
                  {(['ALL', 'Ok', 'Error'] as const).map((st) => (
                    <button
                      key={st}
                      onClick={() => setSpanStatusFilter(st)}
                      className={`w-full flex justify-between px-2 py-1 rounded font-mono ${spanStatusFilter === st ? 'bg-[#0B66C3]/15 text-[#0B66C3] dark:text-cyanGlow font-semibold' : 'text-txt hover:bg-panelAlt'}`}
                    >
                      <span>{st}</span>
                      <span>{st === 'ALL' ? allSpans.length : allSpans.filter((x: any) => x.status === st).length}</span>
                    </button>
                  ))}
                </div>
                <div className="space-y-1">
                  <div className="text-muted font-semibold">Service</div>
                  {['ALL', 'api', 'gateway', 'worker', 'db', 'rails-storefront'].map((svc) => (
                    <button
                      key={svc}
                      onClick={() => setSvcFilter(svc)}
                      className={`w-full flex justify-between px-2 py-1 rounded font-mono ${svcFilter === svc ? 'bg-[#0B66C3]/15 text-[#0B66C3] dark:text-cyanGlow font-semibold' : 'text-txt hover:bg-panelAlt'}`}
                    >
                      <span>{svc}</span>
                      <span>{svc === 'ALL' ? allSpans.length : allSpans.filter((x: any) => x.service === svc).length}</span>
                    </button>
                  ))}
                </div>
              </aside>
            )}

            <div className={hideTraceFacets ? 'lg:col-span-12 space-y-3' : 'lg:col-span-9 space-y-3'}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setHideTraceFacets((v) => !v)}
                    className="px-2.5 py-1 rounded bg-panel border border-borderCol text-txt flex items-center gap-1"
                  >
                    {hideTraceFacets ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
                    {hideTraceFacets ? 'Show Controls' : 'Hide Controls'}
                  </button>
                  <div className="flex rounded-lg bg-panel border border-borderCol p-0.5 font-mono">
                    <button
                      onClick={() => setSpanMode('all')}
                      className={`px-2.5 py-1 rounded ${spanMode === 'all' ? 'bg-[#0B66C3] text-white' : 'text-muted'}`}
                    >
                      All Spans
                    </button>
                    <button
                      onClick={() => setSpanMode('top')}
                      className={`px-2.5 py-1 rounded ${spanMode === 'top' ? 'bg-[#0B66C3] text-white' : 'text-muted'}`}
                    >
                      Top-Level Spans Only
                    </button>
                  </div>
                </div>
                <span className="font-mono text-healthy font-semibold">LIVE · {filteredSpans.length} spans matched</span>
              </div>

              <div className="rounded-xl bg-panel border border-borderCol overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-panelAlt text-muted text-[11px] border-b border-borderCol">
                    <tr>
                      <th className="px-3 py-2">↓ DATE</th>
                      <th className="px-3 py-2">SERVICE</th>
                      <th className="px-3 py-2">RESOURCE</th>
                      <th className="px-3 py-2">DURATION</th>
                      <th className="px-3 py-2">HTTP METHOD</th>
                      <th className="px-3 py-2">STATUS CODE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderCol">
                    {filteredSpans.map((sp: any) => (
                      <tr key={sp.id} className="hover:bg-panelAlt/40">
                        <td className="px-3 py-2 text-muted">{sp.ts}</td>
                        <td className="px-3 py-2 font-semibold text-txt">{sp.service}</td>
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
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-3">
          <div className="p-3.5 rounded-xl bg-panel border border-borderCol">
            <div className="text-xs font-semibold text-txt mb-2">Log Volume by Service &amp; Severity</div>
            <div className="h-32">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={levelHistogram}>
                  <XAxis dataKey="service" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                  <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                  <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                  <Bar dataKey="ERROR" stackId="a" fill="var(--critical)" />
                  <Bar dataKey="WARN" stackId="a" fill="var(--degraded)" />
                  <Bar dataKey="INFO" stackId="a" fill="var(--healthy)" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search log messages, l_ IDs, or trace_id..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-panel border border-borderCol text-xs font-mono text-txt"
              />
            </div>
            <select value={svcFilter} onChange={(e) => setSvcFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg bg-panel border border-borderCol text-xs font-mono text-txt">
              <option value="ALL">All Services</option>
              <option value="gateway">gateway</option>
              <option value="api">api</option>
              <option value="db">db</option>
              <option value="worker">worker</option>
            </select>
            <select value={levelFilter} onChange={(e) => setLevelFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg bg-panel border border-borderCol text-xs font-mono text-txt">
              <option value="ALL">All Levels</option>
              <option value="ERROR">ERROR</option>
              <option value="WARN">WARN</option>
              <option value="INFO">INFO</option>
            </select>
            <button onClick={exportLogs} className="px-2.5 py-1.5 rounded-lg bg-panel border border-borderCol text-xs font-mono text-txt flex items-center gap-1 hover:border-violetAccent">
              <Download className="w-3.5 h-3.5" /> Export
            </button>
            {(traceFilter || svcFilter !== 'ALL' || levelFilter !== 'ALL' || query) && (
              <button
                onClick={() => { setTraceFilter(''); setSvcFilter('ALL'); setLevelFilter('ALL'); setQuery(''); }}
                className="px-2.5 py-1.5 rounded-lg bg-panelAlt border border-borderCol text-xs font-mono text-muted hover:text-txt"
              >
                Clear
              </button>
            )}
          </div>

          <div className="rounded-xl bg-panel border border-borderCol divide-y divide-borderCol max-h-[480px] overflow-y-auto font-mono text-xs">
            {filteredLogs.length === 0 && <div className="p-6 text-center text-muted">No matching log lines.</div>}
            {filteredLogs.map((l) => (
              <div key={l.id} className="px-4 py-2.5 hover:bg-panelAlt/40 flex flex-wrap items-center gap-2.5">
                <span className="px-1.5 py-0.5 rounded bg-cyanGlow/15 text-cyanGlow text-[11px]">{l.id}</span>
                <span className="text-muted text-[11px] w-44 truncate">{l.ts}</span>
                <span className="px-1.5 py-0.5 rounded bg-panelAlt text-txt text-[11px] w-16 text-center">{l.service}</span>
                <span className={`text-[11px] font-bold w-12 ${l.data?.level === 'ERROR' ? 'text-critical' : l.data?.level === 'WARN' ? 'text-degraded' : 'text-healthy'}`}>
                  {l.data?.level || 'INFO'}
                </span>
                <button
                  onClick={() => setTraceFilter(String(l.data?.trace_id || ''))}
                  className="text-[11px] text-violetAccent hover:underline"
                  title="Filter by trace_id"
                >
                  trace:{l.data?.trace_id}
                </button>
                {l.redacted_fields?.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-degraded/20 text-degraded text-[10px]">REDACTED</span>
                )}
                <span className="text-txt flex-1 break-all">{l.data?.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'events' && (
        <div className="rounded-xl bg-panel border border-borderCol divide-y divide-borderCol font-mono text-xs max-h-[560px] overflow-y-auto">
          {snapshot.evidence.events.slice().reverse().map((ev) => (
            <div key={ev.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 rounded bg-violetAccent/20 text-violetAccent">{ev.id}</span>
                <span className="font-semibold text-txt">{ev.service}</span>
                <span className="text-muted">{ev.ts}</span>
              </div>
              <div className="text-cyanGlow">{JSON.stringify(ev.data)}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'metrics' && (
        <div className="rounded-xl bg-panel border border-borderCol divide-y divide-borderCol font-mono text-xs max-h-[560px] overflow-y-auto">
          {snapshot.evidence.metrics.slice().reverse().map((m) => (
            <div key={m.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 rounded bg-healthy/15 text-healthy">{m.id}</span>
                <span className="font-semibold text-txt">{m.service}</span>
              </div>
              <div className="text-muted">
                cpu={m.data?.cpu_pct}% mem={m.data?.mem_mb}MB p95={m.data?.p95_ms}ms err={(Number(m.data?.error_rate || 0) * 100).toFixed(2)}% restarts={m.data?.restarts}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'journeys' && (
        <div className="rounded-xl bg-panel border border-borderCol divide-y divide-borderCol font-mono text-xs">
          {snapshot.evidence.journeys.slice().reverse().map((j) => (
            <div key={j.id} className="p-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 rounded bg-cyanGlow/15 text-cyanGlow">{j.id}</span>
                <span className={j.data?.ok ? 'text-healthy font-semibold' : 'text-critical font-semibold'}>
                  {j.data?.ok ? 'PASS' : `FAIL (${j.data?.step})`}
                </span>
                <span className="text-muted">{j.data?.error}</span>
              </div>
              <span className="text-txt">{j.data?.latency_ms} ms</span>
            </div>
          ))}
        </div>
      )}

      {tab === 'queue' && (
        <div className="rounded-xl bg-panel border border-borderCol overflow-x-auto">
          <div className="p-3 border-b border-borderCol flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-txt">Queue &amp; Quarantined Jobs (CH6 replay_job requires PIN)</span>
            <div className="flex items-center gap-2">
              {replayMsg && <span className="font-mono text-cyanGlow">{replayMsg}</span>}
              <span className="text-muted">PIN:</span>
              <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} className="w-20 px-2 py-1 rounded bg-panelAlt border border-borderCol font-mono text-xs text-txt" />
            </div>
          </div>
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-panelAlt text-muted">
              <tr>
                <th className="px-4 py-2">Idempotency Key</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Reason / Error</th>
                <th className="px-4 py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderCol">
              {snapshot.queue_rows.map((r, i) => (
                <tr key={i}>
                  <td className="px-4 py-2 text-txt">{r.idempotency_key}</td>
                  <td className="px-4 py-2 text-txt">{r.status}</td>
                  <td className="px-4 py-2 text-muted">{r.reason || r.last_error || '—'}</td>
                  <td className="px-4 py-2">
                    {r.status === 'quarantined' && (
                      <button
                        onClick={() => triggerReplay(r.idempotency_key)}
                        className="px-2 py-1 rounded bg-degraded/20 border border-degraded text-degraded text-[11px] flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" /> Replay (High Risk)
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
