import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Server,
  Hexagon,
  AlertOctagon,
  ScrollText,
  GitBranch,
  ShieldCheck,
  Lock,
  BarChart3,
  Flame,
  OctagonAlert,
  Sun,
  Moon,
  Pause,
  Play,
  Search,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ContainerInfo, SentinelSnapshot } from './types/sentinel';
import { OverviewView } from './components/OverviewView';
import { InfraExplorerView } from './components/InfraExplorerView';
import { ClusterMapView } from './components/ClusterMapView';
import { IncidentsView } from './components/IncidentsView';
import { LogsView } from './components/LogsView';
import { DependenciesView } from './components/DependenciesView';
import { ApprovalsView } from './components/ApprovalsView';
import { LedgerView } from './components/LedgerView';
import { EvalView } from './components/EvalView';
import { JudgeView } from './components/JudgeView';
import { ResourceDrawer } from './components/ResourceDrawer';

type PageKey =
  | 'overview'
  | 'infra'
  | 'cluster-map'
  | 'incidents'
  | 'logs'
  | 'dependencies'
  | 'approvals'
  | 'ledger'
  | 'eval'
  | 'judge';

const NAV_ITEMS: Array<{ key: PageKey; label: string; icon: React.ComponentType<any> }> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'infra', label: 'Infrastructure', icon: Server },
  { key: 'cluster-map', label: 'Cluster Map', icon: Hexagon },
  { key: 'incidents', label: 'Incidents', icon: AlertOctagon },
  { key: 'logs', label: 'Logs & Signals', icon: ScrollText },
  { key: 'dependencies', label: 'Dependencies', icon: GitBranch },
  { key: 'approvals', label: 'Approvals', icon: ShieldCheck },
  { key: 'ledger', label: 'Proof & Learn', icon: Lock },
  { key: 'eval', label: 'Eval & Scoreboard', icon: BarChart3 },
  { key: 'judge', label: 'Judge Console', icon: Flame },
];

export default function App() {
  const [snapshot, setSnapshot] = useState<SentinelSnapshot | null>(null);
  const [page, setPage] = useState<PageKey>(() => {
    const p = window.location.pathname.replace('/', '');
    if (p === 'judge') return 'judge';
    if (p === 'cluster-map') return 'cluster-map';
    if (p === 'incidents') return 'incidents';
    return 'overview';
  });
  const [envFilter, setEnvFilter] = useState<'prod' | 'twin' | 'both'>('both');
  const [timeRange, setTimeRange] = useState<'15m' | '1h' | '4h' | 'live'>('live');
  const [paused, setPaused] = useState(false);
  const [dark, setDark] = useState(true);
  const [globalSearch, setGlobalSearch] = useState('');
  const [selectedContainer, setSelectedContainer] = useState<ContainerInfo | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [logsServiceFilter, setLogsServiceFilter] = useState('ALL');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const fetchSnapshot = async () => {
    try {
      const r = await fetch('/api/snapshot');
      if (r.ok) {
        const data = await r.json();
        setSnapshot(data);
      }
    } catch {
      // ignore transient poll error
    }
  };

  useEffect(() => {
    fetchSnapshot();
    if (paused) return;
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/stream');
      es.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(ev.data);
          if (parsed && typeof parsed === 'object' && Array.isArray(parsed.containers)) {
            setSnapshot(parsed);
          }
        } catch {
          // ignore parse error
        }
      };
      es.onerror = () => {
        es?.close();
      };
    } catch {
      // ignore SSE error
    }
    const timer = setInterval(fetchSnapshot, 2500);
    return () => {
      es?.close();
      clearInterval(timer);
    };
  }, [paused]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedContainer(null);
        setGlobalSearch('');
      }
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        document.getElementById('sentinel-global-search')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const slicedMetrics = useMemo(() => {
    const h = snapshot?.metric_history || [];
    if (timeRange === '15m') return h.slice(-30);
    if (timeRange === '1h') return h.slice(-60);
    if (timeRange === '4h') return h.slice(-90);
    return h;
  }, [snapshot?.metric_history, timeRange]);

  const searchMatches = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q || !snapshot) return [];
    const results: Array<{ kind: string; label: string; action: () => void }> = [];
    for (const c of snapshot.containers) {
      if (c.name.toLowerCase().includes(q) || c.service.toLowerCase().includes(q)) {
        results.push({
          kind: 'container',
          label: `${c.name} (${c.status})`,
          action: () => {
            setSelectedContainer(c);
            setGlobalSearch('');
          },
        });
      }
    }
    for (const inc of snapshot.incidents) {
      if (inc.incident_id.toLowerCase().includes(q) || inc.root_service.toLowerCase().includes(q)) {
        results.push({
          kind: 'incident',
          label: `${inc.incident_id} · ${inc.state} (${inc.root_service})`,
          action: () => {
            setSelectedIncidentId(inc.incident_id);
            setPage('incidents');
            setGlobalSearch('');
          },
        });
      }
    }
    return results.slice(0, 6);
  }, [globalSearch, snapshot]);

  const handleApproveAction = async (incId: string, action: 'approve' | 'deny' | 'stop', pin: string) => {
    const r = await fetch(`/api/approvals/${encodeURIComponent(incId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, pin }),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({ detail: 'Command failed' }));
      throw new Error(err.detail || 'Command failed');
    }
    await fetchSnapshot();
  };

  const handleEmergencyStop = async () => {
    if (snapshot?.kill_switch) {
      await fetch('/api/stop/reset', { method: 'POST' });
    } else {
      await fetch('/api/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '2026' }),
      });
    }
    await fetchSnapshot();
  };

  const handleInject = async (faultId: string) => {
    await fetch('/api/chaos/inject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fault_id: faultId }),
    });
    await fetchSnapshot();
  };

  const handleClear = async () => {
    await fetch('/api/chaos/clear', { method: 'POST' });
    await fetchSnapshot();
  };

  const handleResetDemo = async () => {
    await fetch('/api/demo/reset', { method: 'POST' });
    await fetchSnapshot();
  };

  const handleVerifyLedger = async () => {
    const r = await fetch('/api/ledger/verify', { method: 'POST' });
    return await r.json();
  };

  const handleUnfreezeChain = async (chain: string, pin: string) => {
    await fetch('/api/trust/unfreeze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chain, pin }),
    });
    await fetchSnapshot();
  };

  const handleReplayJob = async (key: string, pin: string) => {
    const r = await fetch('/api/jobs/replay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, pin }),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({ detail: 'Replay rejected' }));
      throw new Error(err.detail || 'Replay rejected');
    }
    await fetchSnapshot();
  };

  const pendingCount = snapshot?.incidents.filter((i) => i.state === 'AWAITING_APPROVAL').length || 0;

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-bg text-txt">
      {/* Left Navigation Rail (Desktop) */}
      <aside className="hidden md:flex w-16 lg:w-52 transition-all duration-200 bg-panel border-r border-borderCol flex-col py-4 shrink-0 z-30">
        <div className="px-4 pb-4 mb-2 border-b border-borderCol flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-violetAccent flex items-center justify-center text-white font-bold font-mono shrink-0">
            S
          </div>
          <div className="hidden lg:block whitespace-nowrap">
            <div className="text-sm font-bold tracking-tight text-txt">SENTINEL</div>
            <div className="text-[10px] text-muted font-mono">TRIVORA 2026</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-2">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = page === key;
            return (
              <button
                key={key}
                onClick={() => setPage(key)}
                title={label}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap relative ${
                  active ? 'bg-violetAccent text-white' : 'text-muted hover:bg-panelAlt hover:text-txt'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="hidden lg:inline">{label}</span>
                {key === 'approvals' && pendingCount > 0 && (
                  <span className="ml-auto px-1.5 py-0.5 rounded-full bg-critical text-white text-[10px] font-mono">
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 pb-16 md:pb-0">
        {/* Top Bar */}
        <header className="h-14 px-4 border-b border-borderCol bg-panel flex items-center justify-between gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className="flex rounded-lg bg-panelAlt border border-borderCol p-0.5 text-xs font-mono">
              {(['prod', 'twin', 'both'] as const).map((env) => (
                <button
                  key={env}
                  onClick={() => setEnvFilter(env)}
                  className={`px-2.5 py-1 rounded-md capitalize ${envFilter === env ? 'bg-violetAccent text-white' : 'text-muted hover:text-txt'}`}
                >
                  {env}
                </button>
              ))}
            </div>

            <div className="relative flex-1 max-w-md hidden sm:block">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted" />
              <input
                id="sentinel-global-search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchMatches.length > 0) {
                    searchMatches[0].action();
                  }
                }}
                placeholder="Search services, inc_0001, containers (press /)"
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-panelAlt border border-borderCol text-xs font-mono text-txt focus:outline-none focus:border-violetAccent"
              />
              {searchMatches.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 rounded-lg bg-panel border border-borderCol shadow-xl z-40 divide-y divide-borderCol">
                  {searchMatches.map((m, idx) => (
                    <button
                      key={idx}
                      onClick={m.action}
                      className="w-full px-3 py-2 text-left text-xs font-mono hover:bg-panelAlt flex justify-between"
                    >
                      <span className="text-txt">{m.label}</span>
                      <span className="text-violetAccent uppercase text-[10px]">{m.kind}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden lg:flex rounded-lg bg-panelAlt border border-borderCol p-0.5 text-[11px] font-mono">
              {(['15m', '1h', '4h', 'live'] as const).map((tr) => (
                <button
                  key={tr}
                  onClick={() => setTimeRange(tr)}
                  className={`px-2 py-1 rounded ${timeRange === tr ? 'bg-panel text-txt font-semibold' : 'text-muted hover:text-txt'}`}
                >
                  {tr}
                </button>
              ))}
            </div>

            <button
              onClick={() => setPaused((p) => !p)}
              className="px-2.5 py-1.5 rounded-lg bg-panelAlt border border-borderCol text-xs font-mono flex items-center gap-1 text-txt"
              title="Toggle 2s live updates"
            >
              {paused ? <Play className="w-3.5 h-3.5 text-healthy" /> : <Pause className="w-3.5 h-3.5 text-cyanGlow" />}
              <span className="hidden sm:inline">{paused ? 'Paused' : 'Live 2s'}</span>
            </button>

            <span
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-semibold flex items-center gap-1.5 border ${
                snapshot?.edge_online !== false
                  ? 'bg-healthy/15 border-healthy/40 text-healthy'
                  : 'bg-critical/20 border-critical text-critical'
              }`}
            >
              {snapshot?.edge_online !== false ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{snapshot?.edge_online !== false ? 'EDGE ONLINE' : 'EDGE OFFLINE'}</span>
            </span>

            <button
              onClick={() => setDark((d) => !d)}
              className="p-2 rounded-lg bg-panelAlt border border-borderCol text-txt hover:border-violetAccent"
              title="Toggle dark/light theme"
            >
              {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <button
              onClick={handleEmergencyStop}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
                snapshot?.kill_switch
                  ? 'bg-degraded text-white'
                  : 'bg-critical text-white hover:opacity-90'
              }`}
            >
              <OctagonAlert className="w-3.5 h-3.5" />
              {snapshot?.kill_switch ? 'RESET STOP' : 'STOP'}
            </button>
          </div>
        </header>

        {snapshot?.kill_switch && (
          <div className="px-4 py-2 bg-critical text-white text-xs font-mono flex items-center justify-between">
            <span>EMERGENCY STOP / KILL SWITCH ACTIVE — Production mutations halted.</span>
            <button onClick={handleEmergencyStop} className="underline font-bold">Reset Kill Switch</button>
          </div>
        )}

        {/* Page Body */}
        <main className="flex-1 p-4 sm:p-5 overflow-y-auto">
          {!snapshot ? (
            <div className="space-y-4 animate-pulse">
              <div className="h-24 rounded-xl bg-panel border border-borderCol" />
              <div className="h-72 rounded-xl bg-panel border border-borderCol" />
            </div>
          ) : (
            <>
              {page === 'overview' && (
                <OverviewView
                  snapshot={snapshot}
                  metricHistory={slicedMetrics}
                  onNavigate={(p) => setPage(p as PageKey)}
                  onSelectContainer={setSelectedContainer}
                  onSelectIncident={(id) => {
                    setSelectedIncidentId(id);
                    setPage('incidents');
                  }}
                  onInjectQuick={handleInject}
                  onClearQuick={handleClear}
                />
              )}
              {page === 'infra' && (
                <InfraExplorerView
                  snapshot={snapshot}
                  envFilter={envFilter}
                  onSelectContainer={setSelectedContainer}
                  onNavigateDashboard={(p) => setPage(p as PageKey)}
                />
              )}
              {page === 'cluster-map' && (
                <ClusterMapView
                  snapshot={snapshot}
                  envFilter={envFilter}
                  onSelectContainer={setSelectedContainer}
                />
              )}
              {page === 'incidents' && (
                <IncidentsView
                  snapshot={snapshot}
                  selectedIncidentId={selectedIncidentId}
                  onSelectIncident={setSelectedIncidentId}
                  onApproveAction={handleApproveAction}
                />
              )}
              {page === 'logs' && (
                <LogsView
                  snapshot={snapshot}
                  initialServiceFilter={logsServiceFilter}
                  onReplayJob={handleReplayJob}
                />
              )}
              {page === 'dependencies' && <DependenciesView snapshot={snapshot} />}
              {page === 'approvals' && <ApprovalsView snapshot={snapshot} onApproveAction={handleApproveAction} />}
              {page === 'ledger' && (
                <LedgerView
                  snapshot={snapshot}
                  onVerifyLedger={handleVerifyLedger}
                  onUnfreezeChain={handleUnfreezeChain}
                />
              )}
              {page === 'eval' && <EvalView snapshot={snapshot} />}
              {page === 'judge' && (
                <JudgeView
                  snapshot={snapshot}
                  onInject={handleInject}
                  onClear={handleClear}
                  onResetDemo={handleResetDemo}
                  onOpenIncidents={() => setPage('incidents')}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Nav */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 bg-panel border-t border-borderCol flex overflow-x-auto z-30 px-1 py-1">
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setPage(key)}
            className={`flex-1 min-w-[64px] py-1.5 flex flex-col items-center gap-0.5 text-[10px] ${page === key ? 'text-violetAccent font-semibold' : 'text-muted'}`}
          >
            <Icon className="w-4 h-4" />
            <span className="truncate max-w-[60px]">{label.split(' ')[0]}</span>
          </button>
        ))}
      </nav>

      {/* Right Slide-Over Resource Panel */}
      {snapshot && selectedContainer && (
        <ResourceDrawer
          container={selectedContainer}
          snapshot={snapshot}
          onClose={() => setSelectedContainer(null)}
          onJumpToIncident={(incId) => {
            setSelectedContainer(null);
            setSelectedIncidentId(incId);
            setPage('incidents');
          }}
          onFilterServiceDashboard={(svc) => {
            setSelectedContainer(null);
            setLogsServiceFilter(svc);
            setPage('logs');
          }}
        />
      )}
    </div>
  );
}
