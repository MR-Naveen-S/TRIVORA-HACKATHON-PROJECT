import React, { useMemo, useState } from 'react';
import { Search, Play, Download } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  initialServiceFilter?: string;
  onReplayJob: (key: string, pin: string) => Promise<void>;
}

type SignalTab = 'logs' | 'events' | 'metrics' | 'journeys' | 'queue';

export const LogsView: React.FC<Props> = ({ snapshot, initialServiceFilter = 'ALL', onReplayJob }) => {
  const [tab, setTab] = useState<SignalTab>('logs');
  const [query, setQuery] = useState('');
  const [svcFilter, setSvcFilter] = useState(initialServiceFilter);
  const [levelFilter, setLevelFilter] = useState('ALL');
  const [traceFilter, setTraceFilter] = useState('');
  const [pin, setPin] = useState('2026');
  const [replayMsg, setReplayMsg] = useState('');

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
          <h2 className="text-sm font-semibold text-txt">Log Phase &amp; Raw Evidence Signal Explorer</h2>
          <p className="text-xs text-muted mt-0.5">
            Immutable operational signals tagged with <span className="font-mono text-cyanGlow">l_ / e_ / m_ / j_ / q_</span> prefixes and redacted at ingest.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([
            ['logs', `Logs (l_) · ${snapshot.evidence.logs.length}`],
            ['events', `Events (e_) · ${snapshot.evidence.events.length}`],
            ['metrics', `Metrics (m_) · ${snapshot.evidence.metrics.length}`],
            ['journeys', `Journeys (j_) · ${snapshot.evidence.journeys.length}`],
            ['queue', `Queue (q_) · ${snapshot.queue_rows.length}`],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono ${
                tab === k ? 'bg-violetAccent text-white' : 'bg-panelAlt border border-borderCol text-muted hover:text-txt'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'logs' && (
        <div className="space-y-3">
          {/* Severity Histogram by Service */}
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
