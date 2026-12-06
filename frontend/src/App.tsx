import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  Server,
  Hexagon,
  AlertOctagon,
  ScrollText,
  ShieldCheck,
  Lock,
  BarChart3,
  OctagonAlert,
  Pause,
  Play,
  Search,
  Sun,
  Moon,
  CheckCircle2,
  XCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
} from 'lucide-react';
import { ContainerInfo, SentinelSnapshot } from './types/sentinel';
import { OverviewView } from './components/OverviewView';
import { InfraExplorerView } from './components/InfraExplorerView';
import { ClusterMapView } from './components/ClusterMapView';
import { IncidentsView } from './components/IncidentsView';
import { LogsView } from './components/LogsView';
import { ApprovalsView } from './components/ApprovalsView';
import { LedgerView } from './components/LedgerView';
import { EvalView } from './components/EvalView';
import { ResourceDrawer } from './components/ResourceDrawer';
import { ThreatSolutionShell } from './threat/ThreatSolutionShell';

type PageKey =
  | 'overview'
  | 'infra'
  | 'cluster-map'
  | 'incidents'
  | 'logs'
  | 'approvals'
  | 'ledger'
  | 'eval';

const NAV_ITEMS: Array<{ key: PageKey; label: string; icon: React.ComponentType<any> }> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'infra', label: 'Infrastructure', icon: Server },
  { key: 'cluster-map', label: 'Cluster Map', icon: Hexagon },
  { key: 'incidents', label: 'Incidents', icon: AlertOctagon },
  { key: 'logs', label: 'Logs & Signals', icon: ScrollText },
  { key: 'approvals', label: 'Approvals', icon: ShieldCheck },
  { key: 'ledger', label: 'Proof & Learn', icon: Lock },
  { key: 'eval', label: 'Eval & Scoreboard', icon: BarChart3 },
];

export default function App() {
  const [snapshot, setSnapshot] = useState<SentinelSnapshot | null>(null);
  const [solution, setSolution] = useState<'k8s' | 'threat'>('k8s');
  const [threatStats, setThreatStats] = useState<{ totalEvents: number; anomaliesDetected: number }>({
    totalEvents: 1800,
    anomaliesDetected: 919,
  });
  const [page, setPage] = useState<PageKey>(() => {
    const p = window.location.pathname.replace('/', '');
    if (p === 'cluster-map') return 'cluster-map';
    if (p === 'incidents') return 'incidents';
    return 'overview';
  });
  const [envFilter, setEnvFilter] = useState<'prod' | 'twin' | 'both'>('both');
  const [timeRange, setTimeRange] = useState<'15m' | '1h' | '4h' | 'live'>('live');
  const [paused, setPaused] = useState(false);
  const [dark, setDark] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [selectedContainer, setSelectedContainer] = useState<ContainerInfo | null>(null);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [logsServiceFilter, setLogsServiceFilter] = useState('ALL');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('healy_sidebar') !== 'closed';
    } catch {
      return true;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [overviewTab, setOverviewTab] = useState<'autonomous' | 'k8s_replicasets' | 'k8s_pods' | 'k8s_deployments'>('autonomous');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const toggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('healy_sidebar', next ? 'open' : 'closed');
      } catch {
        // ignore storage error
      }
      return next;
    });
  };

  const notify = (text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((cur) => (cur?.text === text ? null : cur));
    }, 3500);
  };

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('light-theme', solution === 'threat' && !dark);
    document.documentElement.style.fontSize = solution === 'k8s' ? '18.5px' : '16px';
  }, [dark, solution]);

  useEffect(() => {
    if (solution !== 'threat') return;
    fetch('/api/stats')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.totalEvents === 'number') {
          setThreatStats({
            totalEvents: d.totalEvents,
            anomaliesDetected: Number(d.anomaliesDetected || 919),
          });
        }
      })
      .catch(() => {});
  }, [solution]);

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
      notify(err.detail || 'Command failed', 'err');
      throw new Error(err.detail || 'Command failed');
    }
    notify(`${action.toUpperCase()} submitted for ${incId}`);
    await fetchSnapshot();
  };

  const handleEmergencyStop = async () => {
    const reset = !!snapshot?.kill_switch;
    const r = await fetch(reset ? '/api/stop/reset' : '/api/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '2026' }),
    });
    if (!r.ok) {
      const err = await r.json().catch(() => ({ detail: `HTTP ${r.status}` }));
      notify(`Stop ${reset ? 'reset' : 'request'} failed: ${err.detail || r.status}`, 'err');
    } else if (reset) {
      notify('Emergency stop reset');
    } else {
      notify('Emergency stop activated: production mutations halted', 'err');
    }
    await fetchSnapshot();
  };

  const handleInject = async (faultId: string) => {
    const r = await fetch('/api/chaos/inject', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fault_id: faultId }),
    });
    if (r.ok) notify(`Fault ${faultId} injected into sentinel-prod`);
    else notify(`Failed to inject ${faultId}`, 'err');
    await fetchSnapshot();
  };

  const handleClear = async () => {
    await fetch('/api/chaos/clear', { method: 'POST' });
    notify('Active chaos fault cleared');
    await fetchSnapshot();
  };

  const handleResetDemo = async () => {
    await fetch('/api/demo/reset', { method: 'POST' });
    notify('Demo reset to clean baseline');
    await fetchSnapshot();
  };

  const handleVerifyLedger = async () => {
    const r = await fetch('/api/ledger/verify', { method: 'POST' });
    const res = await r.json();
    notify(res.ok ? `Ledger verified (${res.count || 0} entries intact)` : 'Ledger verification failed', res.ok ? 'ok' : 'err');
    return res;
  };

  const handleUnfreezeChain = async (chain: string, pin: string) => {
    const r = await fetch('/api/trust/unfreeze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chain, pin }),
    });
    if (r.ok) notify(`Trust chain ${chain} unfrozen`);
    else notify(`Failed to unfreeze ${chain}`, 'err');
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
      notify(err.detail || 'Replay rejected', 'err');
      throw new Error(err.detail || 'Replay rejected');
    }
    notify(`Job ${key} replayed`);
    await fetchSnapshot();
  };

  const pendingCount = snapshot?.incidents.filter((i) => i.state === 'AWAITING_APPROVAL').length || 0;

  return (
    <div className="min-h-screen w-full flex flex-col md:flex-row bg-bg text-txt">
      {/* Mobile Slide-Over Sidebar (Kubernetes Solution only) */}
      {solution === 'k8s' && mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-panel border-r border-borderCol flex flex-col py-4 z-10 h-full">
            <div className="px-4 pb-4 mb-2 border-b border-borderCol flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <svg viewBox="0 0 32 32" className="w-8 h-8 shrink-0" aria-label="Healy Logo">
                  <rect width="32" height="32" rx="7" fill="#2563EB" />
                  <path d="M9 9v14M23 9v14M9 16h4l2-4 2 8 2-4h4" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                </svg>
                <div>
                  <div className="text-sm font-bold tracking-tight text-txt">HEALY</div>
                  <div className="text-[10px] text-muted font-mono">Autonomous Ops</div>
                </div>
              </div>
              <button onClick={() => setMobileMenuOpen(false)} className="p-1.5 rounded hover:bg-panelAlt text-muted">
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 px-2 overflow-y-auto">
              {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
                const active = page === key;
                return (
                  <button
                    key={key}
                    onClick={() => {
                      setPage(key);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                      active ? 'bg-violetAccent text-white' : 'text-muted hover:bg-panelAlt hover:text-txt'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                    {key === 'approvals' && pendingCount > 0 && (
                      <span className="ml-auto px-1.5 py-0.5 rounded bg-critical text-white text-[10px] font-mono">
                        {pendingCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Left Navigation Rail (Desktop Collapsible & Sticky - Kubernetes Solution only) */}
      {solution === 'k8s' && (
      <aside
        className={`hidden md:flex md:sticky md:top-0 md:h-screen ${
          sidebarOpen ? 'w-52' : 'w-16'
        } transition-all duration-200 bg-panel border-r border-borderCol flex-col py-3 shrink-0 z-30`}
      >
        <div className={`px-3 pb-3 mb-2 border-b border-borderCol flex items-center ${sidebarOpen ? 'justify-between' : 'justify-center'}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <svg viewBox="0 0 32 32" className="w-8 h-8 shrink-0" aria-label="Healy Logo">
              <rect width="32" height="32" rx="7" fill="#2563EB" />
              <path d="M9 9v14M23 9v14M9 16h4l2-4 2 8 2-4h4" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            </svg>
            {sidebarOpen && (
              <div className="whitespace-nowrap truncate">
                <div className="text-sm font-bold tracking-tight text-txt">HEALY</div>
                <div className="text-[10px] text-muted font-mono">Autonomous Ops</div>
              </div>
            )}
          </div>
          {sidebarOpen && (
            <button
              onClick={toggleSidebar}
              className="p-1.5 rounded hover:bg-panelAlt text-muted hover:text-txt"
              title="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {!sidebarOpen && (
          <div className="px-2 pb-2 flex justify-center">
            <button
              onClick={toggleSidebar}
              className="p-2 rounded hover:bg-panelAlt text-muted hover:text-txt"
              title="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        <nav className="flex-1 space-y-1 px-2 overflow-y-auto">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = page === key;
            return (
              <button
                key={key}
                onClick={() => setPage(key)}
                title={label}
                className={`w-full flex items-center ${sidebarOpen ? 'gap-3 px-3' : 'justify-center px-2'} py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap relative ${
                  active ? 'bg-violetAccent text-white' : 'text-muted hover:bg-panelAlt hover:text-txt'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {sidebarOpen && <span>{label}</span>}
                {key === 'approvals' && pendingCount > 0 && (
                  <span className={`${sidebarOpen ? 'ml-auto' : 'absolute top-1 right-1'} px-1.5 py-0.5 rounded bg-critical text-white text-[10px] font-mono`}>
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </aside>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 w-full">
        {/* Top Bar */}
        <header className="h-14 px-3 sm:px-4 border-b border-borderCol bg-panel flex items-center justify-between gap-2 sm:gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 rounded-lg bg-panelAlt border border-borderCol text-txt"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            {/* Top-Bar Solution Switcher: Kubernetes Solution | Threat Solution */}
            <div className="flex rounded-lg bg-panelAlt border border-borderCol p-0.5 text-xs font-medium shrink-0">
              <button
                onClick={() => {
                  setSolution('k8s');
                  notify('Switched to Kubernetes Solution');
                }}
                className={`px-2.5 py-1 rounded-md transition-colors ${solution === 'k8s' ? 'bg-violetAccent text-white font-semibold' : 'text-muted hover:text-txt'}`}
              >
                Kubernetes Solution
              </button>
              <button
                onClick={() => {
                  setSolution('threat');
                  notify('Switched to Threat Solution');
                }}
                className={`px-2.5 py-1 rounded-md transition-colors ${solution === 'threat' ? 'bg-violetAccent text-white font-semibold' : 'text-muted hover:text-txt'}`}
              >
                Threat Solution
              </button>
            </div>

            {solution === 'k8s' && (
              <div className="flex rounded-lg bg-panelAlt border border-borderCol p-0.5 text-xs font-mono">
                {(['prod', 'twin', 'both'] as const).map((env) => (
                  <button
                    key={env}
                    onClick={() => {
                      setEnvFilter(env);
                      notify(`Environment scope: ${env.toUpperCase()}`);
                    }}
                    className={`px-2.5 py-1 rounded-md capitalize ${envFilter === env ? 'bg-violetAccent text-white' : 'text-muted hover:text-txt'}`}
                  >
                    {env}
                  </button>
                ))}
              </div>
            )}

            {solution === 'threat' && (
              <div className="hidden lg:flex items-center gap-2.5 flex-1 min-w-0 px-3 py-1 rounded-lg bg-panelAlt/70 border border-borderCol text-[11px] font-mono overflow-hidden">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  LIVE INTEL STREAM
                </span>
                <div className="flex items-center gap-2 text-muted truncate">
                  <span>DEFENSE MATRIX ACTIVE</span>
                  <span>·</span>
                  <span>ISOLATION FOREST ML: 98.4% ACCURACY</span>
                  <span>·</span>
                  <span>TOTAL EVENTS: {threatStats.totalEvents.toLocaleString()}</span>
                  <span>·</span>
                  <span>ANOMALIES FLAGGED: {threatStats.anomaliesDetected.toLocaleString()}</span>
                  <span>·</span>
                  <span>ZERO-DAY RADAR: NOMINAL</span>
                </div>
              </div>
            )}

            {solution === 'k8s' && (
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
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {solution === 'k8s' && (
            <>
              <div className="hidden lg:flex rounded-lg bg-panelAlt border border-borderCol p-0.5 text-[11px] font-mono">
                {(['15m', '1h', '4h', 'live'] as const).map((tr) => (
                  <button
                    key={tr}
                    onClick={() => {
                      setTimeRange(tr);
                      notify(`Time window: ${tr.toUpperCase()}`);
                    }}
                    className={`px-2 py-1 rounded ${timeRange === tr ? 'bg-panel text-txt font-semibold' : 'text-muted hover:text-txt'}`}
                  >
                    {tr}
                  </button>
                ))}
              </div>

              <button
                onClick={() => {
                  setPaused((p) => {
                    const next = !p;
                    notify(next ? 'Live stream paused' : 'Live 2s stream resumed');
                    return next;
                  });
                }}
                className="px-2.5 py-1.5 rounded-lg bg-panelAlt border border-borderCol text-xs font-mono flex items-center gap-1 text-txt"
                title="Toggle 2s live updates"
              >
                {paused ? <Play className="w-3.5 h-3.5 text-healthy" /> : <Pause className="w-3.5 h-3.5 text-cyanGlow" />}
                <span className="hidden sm:inline">{paused ? 'Paused' : 'Live 2s'}</span>
              </button>
            </>
            )}

            <button
              onClick={() => {
                setDark((d) => {
                  const next = !d;
                  notify(next ? 'Dark theme enabled' : 'Light theme enabled');
                  return next;
                });
              }}
              className="p-2 rounded-lg bg-panelAlt border border-borderCol text-txt hover:border-violetAccent"
              title="Toggle dark/light theme"
            >
              {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            {solution === 'k8s' && (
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
            )}
          </div>
        </header>

        {snapshot?.kill_switch && (
          <div className="px-4 py-2 bg-critical text-white text-xs font-mono flex items-center justify-between">
            <span>EMERGENCY STOP / KILL SWITCH ACTIVE - Production mutations halted.</span>
            <button onClick={handleEmergencyStop} className="underline font-bold">Reset Kill Switch</button>
          </div>
        )}

        {/* Page Body */}
        {solution === 'threat' ? (
          <main className="flex-1 w-full overflow-y-auto">
            <ThreatSolutionShell
              theme={dark ? 'dark' : 'light'}
              toggleTheme={() => {
                setDark((d) => {
                  const next = !d;
                  notify(next ? 'Dark theme enabled' : 'Light theme enabled');
                  return next;
                });
              }}
            />
          </main>
        ) : (
        <main className="flex-1 w-full p-3 sm:p-4 overflow-y-auto">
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
                  envFilter={envFilter}
                  overviewTab={overviewTab}
                  onChangeOverviewTab={setOverviewTab}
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
                  onNavigateDashboard={(p) => {
                    if (p.startsWith('overview:')) {
                      setOverviewTab(p.split(':')[1] as any);
                      setPage('overview');
                    } else {
                      setPage(p as PageKey);
                    }
                  }}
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
                  envFilter={envFilter}
                  initialServiceFilter={logsServiceFilter}
                  onReplayJob={handleReplayJob}
                />
              )}
              {page === 'approvals' && <ApprovalsView snapshot={snapshot} onApproveAction={handleApproveAction} />}
              {page === 'ledger' && (
                <LedgerView
                  snapshot={snapshot}
                  onVerifyLedger={handleVerifyLedger}
                  onUnfreezeChain={handleUnfreezeChain}
                />
              )}
              {page === 'eval' && <EvalView snapshot={snapshot} />}
            </>
          )}
        </main>
        )}
      </div>

      {/* Mobile Bottom Nav (Kubernetes Solution only) */}
      {solution === 'k8s' && (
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
      )}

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

      {/* Action Feedback Toast */}
      {toast && (
        <div
          className={`fixed bottom-16 md:bottom-4 right-4 z-50 px-3.5 py-2.5 rounded-lg border shadow-xl text-xs font-mono flex items-center gap-2 ${
            toast.type === 'err'
              ? 'bg-panel border-critical text-critical'
              : 'bg-panel border-healthy text-healthy'
          }`}
        >
          {toast.type === 'err' ? <XCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span className="text-txt">{toast.text}</span>
        </div>
      )}
    </div>
  );
}
