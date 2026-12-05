import React, { useMemo, useState } from 'react';
import {
  Search,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  Box,
  Server,
  Layers,
  Cpu,
  Network,
  GitFork,
  Activity,
  MoreVertical,
  Copy,
} from 'lucide-react';
import {
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  ZAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  LineChart,
  Line,
  BarChart,
  Bar,
} from 'recharts';
import { ContainerInfo, SentinelSnapshot } from '../types/sentinel';
import { ClusterMapView } from './ClusterMapView';

interface Props {
  snapshot: SentinelSnapshot;
  envFilter: 'prod' | 'twin' | 'both';
  onSelectContainer: (c: ContainerInfo) => void;
  onNavigateDashboard: (page: string) => void;
}

type ResourceKey = 'containers' | 'clusters' | 'pods' | 'deployments' | 'replica_sets' | 'services' | 'nodes';
type SubTab = 'overview' | 'cluster_map';

const RESOURCE_MENU: Array<{ key: ResourceKey; label: string; icon: React.ComponentType<any> }> = [
  { key: 'containers', label: 'Containers', icon: Box },
  { key: 'clusters', label: 'Clusters', icon: Server },
  { key: 'pods', label: 'Pods', icon: Layers },
  { key: 'deployments', label: 'Deployments', icon: GitFork },
  { key: 'replica_sets', label: 'Replica Sets', icon: Cpu },
  { key: 'services', label: 'Services', icon: Network },
  { key: 'nodes', label: 'Nodes', icon: Activity },
];

function statusPillClass(st: string): string {
  const s = st.toLowerCase();
  if (s === 'up' || s === 'running' || s === 'healthy' || s === 'ready') {
    return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30';
  }
  if (s === 'pending' || s === 'degraded' || s === 'restarting') {
    return 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30';
  }
  return 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30';
}

export const InfraExplorerView: React.FC<Props> = ({
  snapshot,
  envFilter,
  onSelectContainer,
  onNavigateDashboard,
}) => {
  const [resource, setResource] = useState<ResourceKey>('containers');
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [hideControls, setHideControls] = useState(false);
  const [showSummaryGraphs, setShowSummaryGraphs] = useState(true);
  const [graphTab, setGraphTab] = useState<'scatter' | 'timeseries'>('scatter');
  const [xMetric, setXMetric] = useState<'cpu_pct' | 'rps'>('cpu_pct');
  const [yMetric, setYMetric] = useState<'mem_mb' | 'p95_ms'>('mem_mb');
  const [xScale, setXScale] = useState<'linear' | 'log'>('linear');
  const [yScale, setYScale] = useState<'linear' | 'log'>('linear');

  const [filterInput, setFilterInput] = useState('');
  const [tagChips, setTagChips] = useState<string[]>([]);
  const [groupBy, setGroupBy] = useState<string>('none');
  const [facetSearch, setFacetSearch] = useState('');
  const compactRows = false;
  const showNetCols = true;
  const [rowMenu, setRowMenu] = useState<{ item: Record<string, any>; kind: ResourceKey } | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [openFacets, setOpenFacets] = useState<Record<string, boolean>>({
    status: true,
    cluster: true,
    namespace: true,
    node: false,
    team: false,
  });

  const inv = snapshot.inventory || {
    containers: snapshot.containers,
    pods: [],
    clusters: [],
    deployments: [],
    replica_sets: [],
    services: [],
    nodes: [],
  };

  const toggleChip = (chip: string) => {
    setTagChips((prev) => (prev.includes(chip) ? prev.filter((x) => x !== chip) : [...prev, chip]));
  };

  const addFilterChipFromInput = () => {
    const val = filterInput.trim();
    if (!val) return;
    if (!tagChips.includes(val)) setTagChips((p) => [...p, val]);
    setFilterInput('');
  };

  // Unified tag matcher across all resource rows
  const matchesTags = (item: Record<string, any>): boolean => {
    const ns = String(item.namespace || '');
    if (envFilter === 'prod' && ns === 'sentinel-twin') return false;
    if (envFilter === 'twin' && ns === 'sentinel-prod') return false;

    const allTerms = [...tagChips, ...(filterInput.trim() ? filterInput.trim().split(/\s+/) : [])];
    return allTerms.every((term) => {
      const t = term.toLowerCase();
      if (t.includes(':')) {
        const [k, v] = t.split(':', 2);
        if (k === 'pod_status' || k === 'status') {
          return String(item.pod_status || item.status || '').toLowerCase().includes(v);
        }
        if (k === 'cluster' || k === 'kube_cluster_name') {
          return String(item.cluster || item.name || '').toLowerCase().includes(v);
        }
        if (k === 'namespace' || k === 'env') {
          return String(item.namespace || '').toLowerCase().includes(v);
        }
        if (k === 'service') {
          return String(item.service || item.name || '').toLowerCase().includes(v);
        }
        if (k === 'node' || k === 'host') {
          return String(item.node || '').toLowerCase().includes(v);
        }
        if (k === 'team') {
          return String(item.k8s_labels?.team || item.labels?.team || item.tier || '').toLowerCase().includes(v);
        }
      }
      return JSON.stringify(item).toLowerCase().includes(t);
    });
  };

  const filteredContainers = useMemo(() => inv.containers.filter(matchesTags), [inv.containers, tagChips, filterInput, envFilter]);
  const filteredPods = useMemo(() => inv.pods.filter(matchesTags), [inv.pods, tagChips, filterInput, envFilter]);
  const filteredDeployments = useMemo(() => inv.deployments.filter(matchesTags), [inv.deployments, tagChips, filterInput, envFilter]);
  const filteredClusters = useMemo(() => inv.clusters.filter(matchesTags), [inv.clusters, tagChips, filterInput, envFilter]);
  const filteredRS = useMemo(() => inv.replica_sets.filter(matchesTags), [inv.replica_sets, tagChips, filterInput, envFilter]);
  const filteredServices = useMemo(() => inv.services.filter(matchesTags), [inv.services, tagChips, filterInput, envFilter]);
  const filteredNodes = useMemo(() => inv.nodes.filter(matchesTags), [inv.nodes, tagChips, filterInput, envFilter]);

  const scatterData = useMemo(() => {
    return filteredContainers.map((c: any) => ({
      name: c.short_image || c.service,
      service: c.service,
      x: Math.max(0.1, Number(c[xMetric] || 1)),
      y: Math.max(1, Number(c[yMetric] || 1)),
      z: Number(c.replicas || 1) * 180,
      status: c.pod_status || 'Running',
    }));
  }, [filteredContainers, xMetric, yMetric]);

  const resourceBarData = useMemo(() => {
    if (resource === 'clusters') {
      return filteredClusters.map((c: any) => ({
        name: String(c.name).slice(0, 18),
        primary: Number(c.cpu_usage_pct || 0),
        secondary: Number(c.mem_usage_pct || 0),
        pLabel: 'CPU %',
        sLabel: 'Mem %',
      }));
    }
    if (resource === 'pods') {
      return filteredPods.slice(0, 16).map((p: any) => ({
        name: String(p.pod_name).slice(0, 16),
        primary: Number(p.cpu_pct || 0),
        secondary: Number(p.restarts || 0),
        pLabel: 'CPU %',
        sLabel: 'Restarts',
      }));
    }
    if (resource === 'deployments') {
      return filteredDeployments.slice(0, 16).map((d: any) => ({
        name: String(d.name).slice(0, 16),
        primary: Number(d.available || 0),
        secondary: Number(d.unavailable || 0),
        pLabel: 'Available',
        sLabel: 'Unavailable',
      }));
    }
    if (resource === 'replica_sets') {
      return filteredRS.slice(0, 16).map((r: any) => ({
        name: String(r.name).slice(0, 16),
        primary: Number(r.ready || 0),
        secondary: Math.max(0, Number(r.desired || 0) - Number(r.ready || 0)),
        pLabel: 'Ready',
        sLabel: 'Not Ready',
      }));
    }
    if (resource === 'services') {
      return filteredServices.slice(0, 16).map((s: any) => ({
        name: String(s.name).slice(0, 16),
        primary: Number(s.endpoints || 0),
        secondary: 0,
        pLabel: 'Endpoints',
        sLabel: 'Errors',
      }));
    }
    if (resource === 'nodes') {
      return filteredNodes.slice(0, 16).map((n: any) => ({
        name: String(n.name).slice(0, 16),
        primary: Number(n.cpu_pct || 0),
        secondary: Number(n.mem_pct || 0),
        pLabel: 'CPU %',
        sLabel: 'Mem %',
      }));
    }
    return [];
  }, [resource, filteredClusters, filteredPods, filteredDeployments, filteredRS, filteredServices, filteredNodes]);

  const activeRowsCount =
    resource === 'containers'
      ? filteredContainers.length
      : resource === 'pods'
      ? filteredPods.length
      : resource === 'deployments'
      ? filteredDeployments.length
      : resource === 'clusters'
      ? filteredClusters.length
      : resource === 'replica_sets'
      ? filteredRS.length
      : resource === 'services'
      ? filteredServices.length
      : filteredNodes.length;

  const groupRows = <T extends Record<string, any>>(rows: T[]): Array<[string, T[]]> => {
    if (groupBy === 'none') return [['All', rows]];
    const m = new Map<string, T[]>();
    for (const r of rows) {
      const k = String(r[groupBy] || r.labels?.[groupBy] || r.k8s_labels?.[groupBy] || 'other');
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return Array.from(m.entries());
  };

  const facetStatuses = [
    { label: 'Running', chip: 'pod_status:running', color: 'bg-emerald-500' },
    { label: 'Pending', chip: 'pod_status:pending', color: 'bg-amber-500' },
    { label: 'CrashLoopBackOff', chip: 'pod_status:crashloopbackoff', color: 'bg-rose-500' },
    { label: 'Error', chip: 'pod_status:error', color: 'bg-rose-600' },
  ];

  const facetClusters = useMemo(
    () => Array.from(new Set(inv.clusters.map((c: any) => String(c.name)))),
    [inv.clusters]
  );
  const facetNamespaces = useMemo(
    () => Array.from(new Set(inv.pods.map((p: any) => String(p.namespace || 'default')))),
    [inv.pods]
  );
  const facetNodes = useMemo(
    () => Array.from(new Set(inv.nodes.map((n: any) => String(n.name)))),
    [inv.nodes]
  );

  return (
    <div className="space-y-3">
      {/* Datadog-style Top Filter by / Group by Bar */}
      <div className="p-2.5 rounded-xl bg-panel border border-borderCol flex flex-wrap items-center gap-2">
        <div className="flex items-center flex-wrap gap-1.5 flex-1 min-w-[260px] bg-panelAlt/60 border border-borderCol rounded-lg px-2.5 py-1">
          <span className="text-[11px] font-semibold text-muted mr-1">Filter by</span>
          {tagChips.map((chip) => (
            <span
              key={chip}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-violetAccent/15 text-violetAccent border border-violetAccent/30 text-[11px] font-mono"
            >
              {chip}
              <button onClick={() => toggleChip(chip)} className="hover:text-critical" aria-label={`Remove ${chip}`}>
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          <input
            value={filterInput}
            onChange={(e) => setFilterInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addFilterChipFromInput()}
            placeholder="Filter by tag or label (e.g. service:api, pod_status:crashloopbackoff) - Enter"
            className="flex-1 min-w-[180px] bg-transparent text-xs font-mono text-txt focus:outline-none py-0.5"
          />
          {(tagChips.length > 0 || filterInput) && (
            <button
              onClick={() => {
                setTagChips([]);
                setFilterInput('');
              }}
              className="text-muted hover:text-txt"
              title="Clear all filters"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 bg-panelAlt/60 border border-borderCol rounded-lg px-2.5 py-1">
          <span className="text-[11px] font-semibold text-muted">Group by</span>
          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value)}
            className="bg-transparent text-xs font-mono text-txt focus:outline-none"
          >
            <option value="none" className="bg-panel">None (Ungrouped)</option>
            <option value="namespace" className="bg-panel">namespace</option>
            <option value="cluster" className="bg-panel">cluster_name</option>
            <option value="service" className="bg-panel">service</option>
            <option value="node" className="bg-panel">node</option>
            <option value="pod_status" className="bg-panel">status</option>
          </select>
        </div>
      </div>

      {/* Main Split Body */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left Resource Selector + Facet Accordions (Full-Height + Scrollable) */}
        {!hideControls && (
          <aside className="lg:col-span-3 flex flex-col gap-3 min-h-[calc(100vh-140px)]">
            {/* Select a resource (7) */}
            <div className="rounded-xl bg-panel border border-borderCol overflow-hidden shrink-0">
              <div className="px-3.5 py-2 bg-panelAlt border-b border-borderCol text-xs font-semibold text-txt">
                Select a resource (7)
              </div>
              <div className="p-1.5 space-y-0.5">
                {RESOURCE_MENU.map(({ key, label, icon: Icon }) => {
                  const active = resource === key;
                  return (
                    <button
                      key={key}
                      onClick={() => setResource(key)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                        active
                          ? 'bg-[#0B66C3] text-white shadow-sm'
                          : 'text-txt hover:bg-panelAlt'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Facet Accordions (Scrollable Body) */}
            <div className="rounded-xl bg-panel border border-borderCol overflow-hidden flex-1 min-h-0 flex flex-col">
              <div className="px-3.5 py-2 bg-panelAlt border-b border-borderCol flex items-center justify-between shrink-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Infrastructure Facets</span>
                <button
                  onClick={() => setHideControls(true)}
                  className="text-[11px] font-mono text-muted hover:text-txt"
                  title="Hide sidebar controls"
                >
                  Hide
                </button>
              </div>
              <div className="p-2.5 border-b border-borderCol shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-muted" />
                  <input
                    value={facetSearch}
                    onChange={(e) => setFacetSearch(e.target.value)}
                    placeholder="Filter facet values..."
                    className="w-full pl-8 pr-2 py-1 rounded bg-panelAlt border border-borderCol text-xs text-txt"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto">
              {/* Status Facet */}
              <div className="border-b border-borderCol">
                <div className="px-3 py-2 flex items-center justify-between text-xs font-semibold text-txt">
                  <button
                    onClick={() => setOpenFacets((p) => ({ ...p, status: !p.status }))}
                    className="flex items-center gap-1"
                  >
                    {openFacets.status ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Status
                  </button>
                  <button onClick={() => setGroupBy('pod_status')} className="text-[11px] text-[#0B66C3] dark:text-cyanGlow hover:underline">
                    Group
                  </button>
                </div>
                {openFacets.status && (
                  <div className="px-3 pb-2.5 space-y-1">
                    {facetStatuses
                      .filter((s) => s.label.toLowerCase().includes(facetSearch.toLowerCase()))
                      .map((st) => {
                        const checked = tagChips.includes(st.chip);
                        return (
                          <label key={st.chip} className="flex items-center gap-2 text-xs py-0.5 cursor-pointer hover:bg-panelAlt/60 rounded px-1">
                            <input type="checkbox" checked={checked} onChange={() => toggleChip(st.chip)} className="rounded" />
                            <span className={`w-1 h-3.5 rounded ${st.color}`} />
                            <span className="text-txt">{st.label}</span>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>

              {/* Cluster Name Facet */}
              <div className="border-b border-borderCol">
                <div className="px-3 py-2 flex items-center justify-between text-xs font-semibold text-txt">
                  <button
                    onClick={() => setOpenFacets((p) => ({ ...p, cluster: !p.cluster }))}
                    className="flex items-center gap-1"
                  >
                    {openFacets.cluster ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Cluster Name
                  </button>
                  <button onClick={() => setGroupBy('cluster')} className="text-[11px] text-[#0B66C3] dark:text-cyanGlow hover:underline">
                    Group
                  </button>
                </div>
                {openFacets.cluster && (
                  <div className="px-3 pb-2.5 space-y-1">
                    {facetClusters
                      .filter((c) => c.toLowerCase().includes(facetSearch.toLowerCase()))
                      .map((cl) => {
                        const chip = `cluster:${cl}`;
                        return (
                          <label key={cl} className="flex items-center gap-2 text-xs py-0.5 cursor-pointer hover:bg-panelAlt/60 rounded px-1 font-mono">
                            <input type="checkbox" checked={tagChips.includes(chip)} onChange={() => toggleChip(chip)} />
                            <span className="text-txt truncate">{cl}</span>
                          </label>
                        );
                      })}
                  </div>
                )}
              </div>

              {/* Namespace Facet */}
              <div className="border-b border-borderCol">
                <div className="px-3 py-2 flex items-center justify-between text-xs font-semibold text-txt">
                  <button
                    onClick={() => setOpenFacets((p) => ({ ...p, namespace: !p.namespace }))}
                    className="flex items-center gap-1"
                  >
                    {openFacets.namespace ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Namespace
                  </button>
                  <button onClick={() => setGroupBy('namespace')} className="text-[11px] text-[#0B66C3] dark:text-cyanGlow hover:underline">
                    Group
                  </button>
                </div>
                {openFacets.namespace && (
                  <div className="px-3 pb-2.5 space-y-1">
                    {facetNamespaces.map((ns) => {
                      const chip = `namespace:${ns}`;
                      return (
                        <label key={ns} className="flex items-center gap-2 text-xs py-0.5 cursor-pointer hover:bg-panelAlt/60 rounded px-1 font-mono">
                          <input type="checkbox" checked={tagChips.includes(chip)} onChange={() => toggleChip(chip)} />
                          <span className="text-txt">{ns}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Node / Host Facet */}
              <div>
                <div className="px-3 py-2 flex items-center justify-between text-xs font-semibold text-txt">
                  <button
                    onClick={() => setOpenFacets((p) => ({ ...p, node: !p.node }))}
                    className="flex items-center gap-1"
                  >
                    {openFacets.node ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Node / Host
                  </button>
                  <button onClick={() => setGroupBy('node')} className="text-[11px] text-[#0B66C3] dark:text-cyanGlow hover:underline">
                    Group
                  </button>
                </div>
                {openFacets.node && (
                  <div className="px-3 pb-2.5 space-y-1">
                    {facetNodes.map((nd) => {
                      const chip = `node:${nd}`;
                      return (
                        <label key={nd} className="flex items-center gap-2 text-xs py-0.5 cursor-pointer hover:bg-panelAlt/60 rounded px-1 font-mono">
                          <input type="checkbox" checked={tagChips.includes(chip)} onChange={() => toggleChip(chip)} />
                          <span className="text-txt truncate">{nd}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
              </div>
            </div>
          </aside>
        )}

        {/* Right Workspace */}
        <div className={`${hideControls ? 'lg:col-span-12' : 'lg:col-span-9'} flex flex-col gap-3 h-full`}>
          {/* Sub-Tabs Overview | Cluster Map + View Dashboard */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borderCol pb-1">
            <div className="flex items-center gap-4">
              <button
                onClick={() => setSubTab('overview')}
                className={`pb-2 text-xs font-semibold border-b-2 transition-colors ${
                  subTab === 'overview' ? 'border-[#0B66C3] dark:border-cyanGlow text-txt' : 'border-transparent text-muted hover:text-txt'
                }`}
              >
                Overview
              </button>
              <button
                onClick={() => setSubTab('cluster_map')}
                className={`pb-2 text-xs font-semibold border-b-2 transition-colors ${
                  subTab === 'cluster_map' ? 'border-[#0B66C3] dark:border-cyanGlow text-txt' : 'border-transparent text-muted hover:text-txt'
                }`}
              >
                Cluster Map
              </button>
            </div>
            <button
              onClick={() => {
                if (resource === 'pods') onNavigateDashboard('overview:k8s_pods');
                else if (resource === 'replica_sets') onNavigateDashboard('overview:k8s_replicasets');
                else if (resource === 'deployments') onNavigateDashboard('overview:k8s_deployments');
                else onNavigateDashboard('overview');
              }}
              className="px-2.5 py-1 rounded bg-panel border border-borderCol text-xs text-txt hover:border-violetAccent flex items-center gap-1"
            >
              View {RESOURCE_MENU.find((r) => r.key === resource)?.label} Dashboard <ExternalLink className="w-3 h-3" />
            </button>
          </div>

          {subTab === 'cluster_map' ? (
            <ClusterMapView snapshot={snapshot} envFilter={envFilter} onSelectContainer={onSelectContainer} />
          ) : (
            <>
              {/* Summary Graphs (All 7 Resources) */}
              <div className="rounded-xl bg-panel border border-borderCol overflow-hidden shrink-0">
                <div className="px-4 py-2 border-b border-borderCol flex items-center justify-between bg-panelAlt/50">
                  <button
                    onClick={() => setShowSummaryGraphs((v) => !v)}
                    className="text-xs font-semibold text-txt flex items-center gap-1.5"
                  >
                    {showSummaryGraphs ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    Summary Graphs
                  </button>
                  {showSummaryGraphs && (
                    <div className="flex items-center gap-1 bg-panel border border-borderCol rounded-lg p-0.5 text-xs">
                      <button
                        onClick={() => setGraphTab('scatter')}
                        className={`px-2.5 py-0.5 rounded font-medium ${graphTab === 'scatter' ? 'bg-[#0B66C3] text-white' : 'text-muted'}`}
                      >
                        {resource === 'containers' ? 'Scatter Plot' : 'Distribution'}
                      </button>
                      <button
                        onClick={() => setGraphTab('timeseries')}
                        className={`px-2.5 py-0.5 rounded font-medium ${graphTab === 'timeseries' ? 'bg-[#0B66C3] text-white' : 'text-muted'}`}
                      >
                        Timeseries
                      </button>
                    </div>
                  )}
                </div>

                {showSummaryGraphs && graphTab === 'scatter' && resource === 'containers' && (
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted">x-axis</span>
                        <select value={xMetric} onChange={(e) => setXMetric(e.target.value as any)} className="px-2 py-0.5 rounded bg-panelAlt border border-borderCol text-txt">
                          <option value="cpu_pct">Avg Total CPU %</option>
                          <option value="rps">Avg RPS</option>
                        </select>
                        <select value={xScale} onChange={(e) => setXScale(e.target.value as any)} className="px-2 py-0.5 rounded bg-panelAlt border border-borderCol text-txt">
                          <option value="linear">Linear scale</option>
                          <option value="log">Log scale</option>
                        </select>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-muted">y-axis</span>
                        <select value={yMetric} onChange={(e) => setYMetric(e.target.value as any)} className="px-2 py-0.5 rounded bg-panelAlt border border-borderCol text-txt">
                          <option value="mem_mb">Avg RSS Memory (MB)</option>
                          <option value="p95_ms">Avg p95 Latency (ms)</option>
                        </select>
                        <select value={yScale} onChange={(e) => setYScale(e.target.value as any)} className="px-2 py-0.5 rounded bg-panelAlt border border-borderCol text-txt">
                          <option value="linear">Linear scale</option>
                          <option value="log">Log scale</option>
                        </select>
                      </div>
                      <span className="text-muted ml-auto">Showing {scatterData.length} container groups</span>
                    </div>
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                          <XAxis
                            type="number"
                            dataKey="x"
                            scale={xScale}
                            domain={['auto', 'auto']}
                            tickCount={7}
                            tickFormatter={(v) => (Number(v) >= 10 ? Math.round(Number(v)).toString() : Number(v).toFixed(1))}
                            name={xMetric === 'cpu_pct' ? 'CPU %' : 'RPS'}
                            tick={{ fontSize: 10, fill: 'var(--muted)' }}
                          />
                          <YAxis
                            type="number"
                            dataKey="y"
                            scale={yScale}
                            domain={['auto', 'auto']}
                            tickCount={5}
                            tickFormatter={(v) => Math.round(Number(v)).toString()}
                            name={yMetric === 'mem_mb' ? 'RSS MB' : 'p95 ms'}
                            tick={{ fontSize: 10, fill: 'var(--muted)' }}
                          />
                          <ZAxis type="number" dataKey="z" range={[60, 520]} />
                          <Tooltip
                            cursor={{ strokeDasharray: '3 3' }}
                            contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }}
                            formatter={(val: any, name: any) => [val, name]}
                          />
                          <Scatter data={scatterData} fill="#4A7BB7" fillOpacity={0.72} />
                        </ScatterChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                {showSummaryGraphs && graphTab === 'scatter' && resource !== 'containers' && (
                  <div className="p-3.5 h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={resourceBarData} margin={{ top: 6, right: 12, bottom: 4, left: 0 }}>
                        <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--border)" opacity={0.55} />
                        <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--muted)' }} axisLine={{ stroke: 'var(--border)' }} tickLine={false} />
                        <YAxis tick={{ fontSize: 10, fill: 'var(--muted)' }} axisLine={false} tickLine={false} />
                        <Tooltip
                          cursor={{ fill: 'rgba(11, 102, 195, 0.06)' }}
                          contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11, borderRadius: 8 }}
                        />
                        <Bar
                          dataKey="primary"
                          name={resourceBarData[0]?.pLabel || 'Primary'}
                          fill="#2563EB"
                          maxBarSize={36}
                          radius={[4, 4, 0, 0]}
                        />
                        <Bar
                          dataKey="secondary"
                          name={resourceBarData[0]?.sLabel || 'Secondary'}
                          fill="#38BDF8"
                          maxBarSize={36}
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}

                {showSummaryGraphs && graphTab === 'timeseries' && (
                  <div className="p-3.5 h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={snapshot.metric_history}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="ts" hide />
                        <YAxis tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                        <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                        <Line type="monotone" dataKey="p95_ms" name="p95 ms" stroke="var(--cyan)" strokeWidth={2} dot={false} />
                        <Line type="monotone" dataKey="api_mem_mb" name="API Mem MB" stroke="var(--violet)" strokeWidth={2} dot={false} />
                        <Line type="monotone" dataKey="rps" name="RPS" stroke="var(--healthy)" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              {/* Control Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setHideControls((v) => !v)}
                    className="px-2.5 py-1 rounded bg-panel border border-borderCol text-txt hover:border-violetAccent flex items-center gap-1.5"
                  >
                    {hideControls ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
                    {hideControls ? 'Show Controls' : 'Hide Controls'}
                  </button>
                  <span className="font-mono text-muted">
                    Showing 1–{activeRowsCount} of {activeRowsCount} matching {resource.replace('_', ' ')}
                  </span>
                </div>
              </div>

              {/* Resource Table */}
              <div className="flex-1 min-h-0 rounded-xl bg-panel border border-borderCol overflow-x-auto max-h-[540px] overflow-y-auto">
                {resource === 'containers' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-panelAlt text-muted font-mono text-[11px] border-b border-borderCol">
                      <tr>
                        <th className="px-3 py-2.5">NAME</th>
                        <th className="px-3 py-2.5">CPU %</th>
                        <th className="px-3 py-2.5">↓ RSS MEMORY</th>
                        {showNetCols && <th className="px-3 py-2.5">TX</th>}
                        {showNetCols && <th className="px-3 py-2.5">RX</th>}
                        <th className="px-3 py-2.5">STATUS</th>
                        <th className="px-3 py-2.5">STARTED (AGO)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderCol font-mono">
                      {groupRows(filteredContainers).map(([gName, rows]) => (
                        <React.Fragment key={gName}>
                          {groupBy !== 'none' && (
                            <tr
                              onClick={() => setCollapsedGroups((p) => ({ ...p, [gName]: !p[gName] }))}
                              className="bg-panelAlt/70 cursor-pointer"
                            >
                              <td colSpan={7} className="px-3 py-2 font-semibold text-txt">
                                {gName} ({rows.length})
                              </td>
                            </tr>
                          )}
                          {!collapsedGroups[gName] &&
                            rows.map((c: any) => (
                              <tr
                                key={c.id}
                                onClick={() => onSelectContainer(c)}
                                className="hover:bg-[#0B66C3]/10 cursor-pointer transition-colors"
                              >
                                <td className={`px-3 ${compactRows ? 'py-1.5' : 'py-2.5'} text-txt font-medium`}>
                                  <div className="flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-sm bg-[#326CE5] shrink-0" />
                                    <span className="truncate max-w-[280px]">{c.name}</span>
                                    {c.incident_id && (
                                      <span className="px-1.5 py-0.5 rounded bg-cyanGlow/15 text-cyanGlow text-[10px]">
                                        {c.incident_id}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2 w-28">
                                  <div className="text-[11px] text-txt">{Number(c.cpu_pct).toFixed(1)}%</div>
                                  <div className="h-1 rounded bg-panelAlt overflow-hidden mt-0.5">
                                    <div className="h-full bg-[#3B82F6]" style={{ width: `${Math.min(100, c.cpu_pct)}%` }} />
                                  </div>
                                </td>
                                <td className="px-3 py-2 w-32">
                                  <div className="text-[11px] text-txt">{Number(c.mem_mb).toFixed(0)} MB</div>
                                  <div className="h-1 rounded bg-panelAlt overflow-hidden mt-0.5">
                                    <div className="h-full bg-[#0EA5E9]" style={{ width: `${Math.min(100, c.mem_pct)}%` }} />
                                  </div>
                                </td>
                                {showNetCols && <td className="px-3 py-2 text-muted">{c.tx_kbps} KB</td>}
                                {showNetCols && <td className="px-3 py-2 text-muted">{c.rx_kbps} KB</td>}
                                <td className="px-3 py-2">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${statusPillClass(c.pod_status === 'Running' ? 'UP' : c.pod_status)}`}>
                                    {c.pod_status === 'Running' ? 'UP' : c.pod_status}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-muted">{c.age}</td>
                              </tr>
                            ))}
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                )}

                {resource === 'pods' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-panelAlt text-muted font-mono text-[11px] border-b border-borderCol">
                      <tr>
                        <th className="px-3 py-2.5">POD NAME</th>
                        <th className="px-3 py-2.5">STATUS</th>
                        <th className="px-3 py-2.5">READY</th>
                        <th className="px-3 py-2.5">RESTARTS</th>
                        <th className="px-3 py-2.5">AGE</th>
                        <th className="px-3 py-2.5">KUBERNETES LABELS</th>
                        <th className="px-2 py-2.5 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderCol font-mono">
                      {filteredPods.map((p: any) => (
                        <tr
                          key={p.pod_name}
                          onClick={() => onSelectContainer(p.container)}
                          className="hover:bg-[#0B66C3]/10 cursor-pointer"
                        >
                          <td className="px-3 py-2.5 font-medium text-txt">{p.pod_name}</td>
                          <td className="px-3 py-2.5">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${statusPillClass(p.status)}`}>
                              {p.status}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-txt">{p.ready}</td>
                          <td className={`px-3 py-2.5 ${p.restarts > 0 ? 'text-critical font-bold' : 'text-txt'}`}>{p.restarts}</td>
                          <td className="px-3 py-2.5 text-muted">{p.age}</td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {Object.entries(p.labels || {}).slice(0, 3).map(([k, v]) => (
                                <span key={k} className="px-1.5 py-0.5 rounded bg-[#326CE5]/12 text-[#1D4ED8] dark:text-sky-300 text-[10px]">
                                  {k}:{String(v)}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              onClick={() => setRowMenu({ item: p, kind: 'pods' })}
                              className="p-1 rounded hover:bg-panelAlt text-muted hover:text-txt"
                              title="View related & actions"
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {resource === 'clusters' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-panelAlt text-muted font-mono text-[11px] border-b border-borderCol">
                      <tr>
                        <th className="px-3 py-2.5">CLUSTER NAME</th>
                        <th className="px-3 py-2.5">AGE</th>
                        <th className="px-3 py-2.5">VERSIONS</th>
                        <th className="px-3 py-2.5">NODE COUNT</th>
                        <th className="px-3 py-2.5">CPU CAPACITY</th>
                        <th className="px-3 py-2.5">CPU USAGE</th>
                        <th className="px-3 py-2.5">MEMORY USAGE</th>
                        <th className="px-3 py-2.5">PODS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderCol font-mono">
                      {filteredClusters.map((cl: any) => (
                        <tr key={cl.name} onClick={() => { setTagChips([`cluster:${cl.name}`]); setResource('pods'); }} className="hover:bg-[#0B66C3]/10 cursor-pointer">
                          <td className="px-3 py-2.5 font-semibold text-txt">{cl.name}</td>
                          <td className="px-3 py-2.5 text-muted">{cl.age}</td>
                          <td className="px-3 py-2.5 text-txt">{cl.version}</td>
                          <td className="px-3 py-2.5 text-txt">{cl.node_count}</td>
                          <td className="px-3 py-2.5 text-txt">{cl.cpu_capacity}</td>
                          <td className="px-3 py-2.5 w-28">
                            <div className="text-[11px] text-txt">{cl.cpu_usage_pct}%</div>
                            <div className="h-1 rounded bg-panelAlt mt-0.5"><div className="h-full bg-[#3B82F6]" style={{ width: `${Math.min(100, cl.cpu_usage_pct)}%` }} /></div>
                          </td>
                          <td className="px-3 py-2.5 w-32">
                            <div className="text-[11px] text-txt">{cl.mem_usage_pct}%</div>
                            <div className="h-1 rounded bg-panelAlt mt-0.5"><div className="h-full bg-[#0EA5E9]" style={{ width: `${Math.min(100, cl.mem_usage_pct)}%` }} /></div>
                          </td>
                          <td className="px-3 py-2.5 text-txt">{cl.pods_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {resource === 'deployments' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-panelAlt text-muted font-mono text-[11px] border-b border-borderCol">
                      <tr>
                        <th className="px-3 py-2.5">↑ DEPLOYMENT NAME</th>
                        <th className="px-3 py-2.5">CURRENT / DESIRED</th>
                        <th className="px-3 py-2.5">UP TO DATE</th>
                        <th className="px-3 py-2.5">AVAILABLE</th>
                        <th className="px-3 py-2.5">AGE</th>
                        <th className="px-3 py-2.5">KUBERNETES LABELS</th>
                        <th className="px-2 py-2.5 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderCol font-mono">
                      {filteredDeployments.map((d: any) => (
                        <tr
                          key={d.name}
                          onClick={() => onSelectContainer({ ...d, id: d.name, drawer_kind: 'deployment', k8s_labels: d.labels, status: d.unavailable > 0 ? 'degraded' : 'running', health: d.unavailable > 0 ? 'degraded' : 'healthy', restarts: 0, cpu_pct: 18, mem_mb: 128 })}
                          className="hover:bg-[#0B66C3]/10 cursor-pointer"
                        >
                          <td className="px-3 py-2.5 font-semibold text-txt">{d.name}</td>
                          <td className="px-3 py-2.5 text-txt">{d.current_desired}</td>
                          <td className="px-3 py-2.5 text-txt">{d.up_to_date}</td>
                          <td className="px-3 py-2.5 text-healthy font-semibold">{d.available}</td>
                          <td className="px-3 py-2.5 text-muted">{d.age}</td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {Object.entries(d.labels || {}).slice(0, 3).map(([k, v]) => (
                                <span key={k} className="px-1.5 py-0.5 rounded bg-[#326CE5]/12 text-[#1D4ED8] dark:text-sky-300 text-[10px]">
                                  {k}:{String(v)}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                            <button
                              onClick={() => setRowMenu({ item: d, kind: 'deployments' })}
                              className="p-1 rounded hover:bg-panelAlt text-muted hover:text-txt"
                              title="View related & actions"
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {resource === 'replica_sets' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-panelAlt text-muted font-mono text-[11px] border-b border-borderCol">
                      <tr>
                        <th className="px-3 py-2.5">REPLICA SET</th>
                        <th className="px-3 py-2.5">DEPLOYMENT</th>
                        <th className="px-3 py-2.5">DESIRED</th>
                        <th className="px-3 py-2.5">CURRENT</th>
                        <th className="px-3 py-2.5">READY</th>
                        <th className="px-3 py-2.5">AGE</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderCol font-mono">
                      {filteredRS.map((rs: any) => (
                        <tr key={rs.name} className="hover:bg-[#0B66C3]/10">
                          <td className="px-3 py-2.5 font-semibold text-txt">{rs.name}</td>
                          <td className="px-3 py-2.5 text-muted">{rs.deployment}</td>
                          <td className="px-3 py-2.5 text-txt">{rs.desired}</td>
                          <td className="px-3 py-2.5 text-txt">{rs.current}</td>
                          <td className="px-3 py-2.5 text-healthy">{rs.ready}</td>
                          <td className="px-3 py-2.5 text-muted">{rs.age}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {resource === 'services' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-panelAlt text-muted font-mono text-[11px] border-b border-borderCol">
                      <tr>
                        <th className="px-3 py-2.5">SERVICE NAME</th>
                        <th className="px-3 py-2.5">NAMESPACE</th>
                        <th className="px-3 py-2.5">TYPE</th>
                        <th className="px-3 py-2.5">CLUSTER IP</th>
                        <th className="px-3 py-2.5">PORTS</th>
                        <th className="px-3 py-2.5">ENDPOINTS</th>
                        <th className="px-3 py-2.5">AGE</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderCol font-mono">
                      {filteredServices.map((s: any, idx: number) => (
                        <tr key={`${s.namespace}-${s.name}-${idx}`} onClick={() => { setTagChips([`service:${s.name}`]); setResource('pods'); }} className="hover:bg-[#0B66C3]/10 cursor-pointer">
                          <td className="px-3 py-2.5 font-semibold text-txt">{s.name}</td>
                          <td className="px-3 py-2.5 text-muted">{s.namespace}</td>
                          <td className="px-3 py-2.5 text-txt">{s.type}</td>
                          <td className="px-3 py-2.5 text-cyanGlow">{s.cluster_ip}</td>
                          <td className="px-3 py-2.5 text-txt">{s.ports}</td>
                          <td className="px-3 py-2.5 text-healthy">{s.endpoints}</td>
                          <td className="px-3 py-2.5 text-muted">{s.age}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

                {resource === 'nodes' && (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-panelAlt text-muted font-mono text-[11px] border-b border-borderCol">
                      <tr>
                        <th className="px-3 py-2.5">NODE NAME</th>
                        <th className="px-3 py-2.5">CLUSTER</th>
                        <th className="px-3 py-2.5">ZONE</th>
                        <th className="px-3 py-2.5">STATUS</th>
                        <th className="px-3 py-2.5">PODS</th>
                        <th className="px-3 py-2.5">CPU %</th>
                        <th className="px-3 py-2.5">MEM %</th>
                        <th className="px-3 py-2.5">KUBELET</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderCol font-mono">
                      {filteredNodes.map((n: any) => (
                        <tr key={n.name} onClick={() => { setTagChips([`node:${n.name}`]); setResource('pods'); }} className="hover:bg-[#0B66C3]/10 cursor-pointer">
                          <td className="px-3 py-2.5 font-semibold text-txt">{n.name}</td>
                          <td className="px-3 py-2.5 text-muted">{n.cluster}</td>
                          <td className="px-3 py-2.5 text-muted">{n.zone}</td>
                          <td className="px-3 py-2.5"><span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${statusPillClass('running')}`}>{n.status}</span></td>
                          <td className="px-3 py-2.5 text-txt">{n.pods}</td>
                          <td className="px-3 py-2.5 text-txt">{n.cpu_pct}%</td>
                          <td className="px-3 py-2.5 text-txt">{n.mem_pct}%</td>
                          <td className="px-3 py-2.5 text-muted">{n.kubelet}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Row Context Menu Modal (Image 3: View related + Other actions) */}
      {rowMenu && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30"
          onClick={() => setRowMenu(null)}
        >
          <div
            className="w-72 rounded-xl bg-panel border border-borderCol shadow-2xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3.5 py-2.5 border-b border-borderCol flex items-center justify-between bg-panelAlt/70">
              <div>
                <div className="text-[10px] font-mono text-muted uppercase">{rowMenu.kind.slice(0, -1)}</div>
                <div className="font-mono font-semibold text-txt truncate max-w-[200px]">{rowMenu.item.pod_name || rowMenu.item.name}</div>
              </div>
              <button
                onClick={() => {
                  navigator.clipboard?.writeText(rowMenu.item.pod_name || rowMenu.item.name || '').catch(() => {});
                  setRowMenu(null);
                }}
                className="p-1.5 rounded hover:bg-panel text-muted hover:text-txt"
                title="Copy name"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="px-3.5 py-1.5 bg-[#0B66C3] text-white font-semibold text-[11px]">View related</div>
            <div className="p-1 space-y-0.5 font-mono">
              {([
                ['clusters', 'Cluster', `cluster:${rowMenu.item.cluster || 'sentinel-prod-aks'}`],
                ['pods', 'Pod', `service:${rowMenu.item.service}`],
                ['deployments', 'Deployment', `service:${rowMenu.item.service}`],
                ['replica_sets', 'Replicaset', `service:${rowMenu.item.service}`],
                ['services', 'Service', `service:${rowMenu.item.service}`],
                ['nodes', 'Node', `node:${rowMenu.item.node || 'sentinel-node-prod-01'}`],
              ] as const).map(([resKey, label, chip]) => (
                <button
                  key={resKey}
                  onClick={() => {
                    setTagChips([chip]);
                    setResource(resKey);
                    setRowMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 rounded hover:bg-panelAlt text-txt flex items-center gap-2"
                >
                  <span className="w-2 h-2 rounded-sm bg-[#326CE5]" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <div className="px-3.5 py-1.5 border-t border-borderCol text-[11px] font-semibold text-muted">Other actions</div>
            <div className="p-1 space-y-0.5">
              <button
                onClick={() => {
                  const target = rowMenu.item.container || { ...rowMenu.item, id: rowMenu.item.name, drawer_kind: 'deployment', k8s_labels: rowMenu.item.labels };
                  onSelectContainer(target);
                  setRowMenu(null);
                }}
                className="w-full text-left px-3 py-1.5 rounded hover:bg-panelAlt text-txt"
              >
                View more details
              </button>
              <button
                onClick={() => {
                  onNavigateDashboard('overview');
                  setRowMenu(null);
                }}
                className="w-full text-left px-3 py-1.5 rounded hover:bg-panelAlt text-txt"
              >
                View pods dashboard
              </button>
              <button
                onClick={() => {
                  navigator.clipboard?.writeText(JSON.stringify(rowMenu.item.labels || {})).catch(() => {});
                  setRowMenu(null);
                }}
                className="w-full text-left px-3 py-1.5 rounded hover:bg-panelAlt text-txt"
              >
                Copy tags
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
