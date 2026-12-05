import React, { useMemo, useState } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  createColumnHelper,
  SortingState,
  ColumnDef,
} from '@tanstack/react-table';
import { Server, Layers, Box, Tag, ListOrdered, Search, ChevronDown, ChevronRight, Download, Columns } from 'lucide-react';
import { ContainerInfo, SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  envFilter: 'prod' | 'twin' | 'both';
  onSelectContainer: (c: ContainerInfo) => void;
}

type ResourceTab = 'clusters' | 'namespaces' | 'services' | 'containers' | 'images' | 'jobs';
type GroupBy = 'none' | 'namespace' | 'service' | 'status' | 'image_tag';

const colHelper = createColumnHelper<ContainerInfo>();

export const InfraExplorerView: React.FC<Props> = ({ snapshot, envFilter, onSelectContainer }) => {
  const [resTab, setResTab] = useState<ResourceTab>('containers');
  const [search, setSearch] = useState('');
  const [facetStatus, setFacetStatus] = useState<string>('');
  const [facetService, setFacetService] = useState<string>('');
  const [facetNs, setFacetNs] = useState<string>('');
  const [groupBy, setGroupBy] = useState<GroupBy>('namespace');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [showNetCols, setShowNetCols] = useState(false);

  const filteredContainers = useMemo(() => {
    return snapshot.containers.filter((c) => {
      if (envFilter === 'prod' && c.namespace !== 'sentinel-prod') return false;
      if (envFilter === 'twin' && c.namespace !== 'sentinel-twin') return false;
      if (facetStatus && c.status !== facetStatus && c.health !== facetStatus) return false;
      if (facetService && c.service !== facetService) return false;
      if (facetNs && c.namespace !== facetNs) return false;
      if (search.trim()) {
        const terms = search.trim().toLowerCase().split(/\s+/);
        const match = terms.every((t) => {
          if (t.includes(':')) {
            const [k, v] = t.split(':', 2);
            if (k === 'service') return c.service.toLowerCase().includes(v);
            if (k === 'status') return c.status.toLowerCase().includes(v) || c.health.toLowerCase().includes(v);
            if (k === 'namespace' || k === 'env') return c.namespace.toLowerCase().includes(v);
            if (k === 'image') return c.image_tag.toLowerCase().includes(v);
          }
          return c.name.toLowerCase().includes(t) || c.service.toLowerCase().includes(t) || c.image_tag.toLowerCase().includes(t);
        });
        if (!match) return false;
      }
      return true;
    });
  }, [snapshot.containers, envFilter, facetStatus, facetService, facetNs, search]);

  const statusCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of snapshot.containers) m[c.status] = (m[c.status] || 0) + 1;
    return m;
  }, [snapshot.containers]);

  const serviceCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of snapshot.containers) m[c.service] = (m[c.service] || 0) + 1;
    return m;
  }, [snapshot.containers]);

  const columns = useMemo(() => {
    const base: ColumnDef<ContainerInfo, any>[] = [
      colHelper.accessor('name', {
        header: 'Container / Pod',
        cell: (info) => (
          <div className="font-mono text-xs font-semibold text-txt flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${info.row.original.health === 'healthy' ? 'bg-healthy' : info.row.original.health === 'degraded' ? 'bg-degraded' : 'bg-critical'}`} />
            {info.getValue()}
          </div>
        ),
      }),
      colHelper.accessor('service', {
        header: 'Service',
        cell: (i) => <span className="font-mono text-xs text-muted">{i.getValue()}</span>,
      }),
      colHelper.accessor('namespace', {
        header: 'Namespace',
        cell: (i) => (
          <span
            className="text-[11px] font-mono px-1.5 py-0.5 rounded"
            style={
              i.getValue() === 'sentinel-twin'
                ? { backgroundColor: 'var(--twin-badge-bg)', color: 'var(--twin-badge-text)' }
                : { backgroundColor: 'rgba(124,92,255,0.14)', color: 'var(--violet)' }
            }
          >
            {i.getValue()}
          </span>
        ),
      }),
      colHelper.accessor('status', {
        header: 'Status',
        cell: (i) => (
          <span className={`text-xs font-mono ${i.getValue() === 'running' ? 'text-healthy' : i.getValue() === 'restarting' ? 'text-degraded' : 'text-critical'}`}>
            {i.getValue()}
          </span>
        ),
      }),
      colHelper.accessor('cpu_pct', {
        header: 'CPU %',
        cell: (i) => {
          const v = i.getValue();
          return (
            <div className="w-24">
              <div className="text-[11px] font-mono tabular-nums text-txt">{v.toFixed(1)}%</div>
              <div className="h-1.5 rounded bg-panelAlt overflow-hidden mt-0.5">
                <div className={`h-full ${v > 75 ? 'bg-critical' : v > 45 ? 'bg-degraded' : 'bg-healthy'}`} style={{ width: `${Math.min(100, v)}%` }} />
              </div>
            </div>
          );
        },
      }),
      colHelper.accessor('mem_pct', {
        header: 'Memory',
        cell: (i) => {
          const c = i.row.original;
          return (
            <div className="w-28">
              <div className="flex justify-between text-[11px] font-mono tabular-nums text-txt">
                <span>{c.mem_mb.toFixed(0)}MB</span>
                <span className="text-muted">{c.mem_pct}%</span>
              </div>
              <div className="h-1.5 rounded bg-panelAlt overflow-hidden mt-0.5">
                <div className={`h-full ${c.mem_pct > 75 ? 'bg-critical' : c.mem_pct > 50 ? 'bg-degraded' : 'bg-cyanGlow'}`} style={{ width: `${Math.min(100, c.mem_pct)}%` }} />
              </div>
            </div>
          );
        },
      }),
      colHelper.accessor('restarts', {
        header: 'Restarts',
        cell: (i) => <span className={`font-mono text-xs tabular-nums ${i.getValue() > 0 ? 'text-degraded font-bold' : 'text-muted'}`}>{i.getValue()}</span>,
      }),
      colHelper.accessor('image_tag', {
        header: 'Image',
        cell: (i) => <span className="font-mono text-xs text-muted">{i.getValue()}</span>,
      }),
      colHelper.accessor('rps', {
        header: 'RPS',
        cell: (i) => <span className="font-mono text-xs tabular-nums text-txt">{i.getValue().toFixed(1)}</span>,
      }),
      colHelper.accessor('p95_ms', {
        header: 'p95 ms',
        cell: (i) => <span className={`font-mono text-xs tabular-nums ${i.getValue() > 150 ? 'text-degraded font-semibold' : 'text-txt'}`}>{i.getValue().toFixed(1)}</span>,
      }),
      colHelper.accessor('error_rate', {
        header: 'Err %',
        cell: (i) => <span className={`font-mono text-xs tabular-nums ${i.getValue() > 0.05 ? 'text-critical font-semibold' : 'text-txt'}`}>{(i.getValue() * 100).toFixed(2)}%</span>,
      }),
      colHelper.accessor('incident_id', {
        header: 'Incident',
        cell: (i) =>
          i.getValue() ? (
            <span className="px-1.5 py-0.5 rounded bg-cyanGlow/15 text-cyanGlow border border-cyanGlow/40 font-mono text-[11px]">{i.getValue()}</span>
          ) : (
            <span className="text-[11px] text-muted">—</span>
          ),
      }),
    ];
    if (showNetCols) {
      base.splice(8, 0,
        colHelper.accessor('net_rx_kbps', {
          header: 'Net RX',
          cell: (i) => <span className="font-mono text-xs text-muted">{i.getValue()} KB/s</span>,
        }),
        colHelper.accessor('uptime_s', {
          header: 'Uptime',
          cell: (i) => <span className="font-mono text-xs text-muted">{i.getValue()}s</span>,
        })
      );
    }
    return base;
  }, [showNetCols]);

  const table = useReactTable({
    data: filteredContainers,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const groupedRows = useMemo(() => {
    const rows = table.getRowModel().rows;
    if (groupBy === 'none') return [['All Containers', rows] as const];
    const map = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = String(r.original[groupBy] ?? 'unknown');
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }
    return Array.from(map.entries());
  }, [table.getRowModel().rows, groupBy]);

  const exportCsv = () => {
    const hdr = 'name,service,namespace,status,health,cpu_pct,mem_mb,restarts,image_tag,rps,p95_ms,error_rate\n';
    const lines = filteredContainers
      .map((c) => `${c.name},${c.service},${c.namespace},${c.status},${c.health},${c.cpu_pct},${c.mem_mb},${c.restarts},${c.image_tag},${c.rps},${c.p95_ms},${c.error_rate}`)
      .join('\n');
    const blob = new Blob([hdr + lines], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sentinel-containers.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const uniqueImages = useMemo(() => {
    const map = new Map<string, ContainerInfo[]>();
    for (const c of snapshot.containers) {
      const key = `sentinel-${c.service}:${c.image_tag}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(c);
    }
    return Array.from(map.entries());
  }, [snapshot.containers]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-borderCol pb-2.5">
        <div className="flex flex-wrap gap-1.5">
          {([
            ['clusters', 'Clusters', Server],
            ['namespaces', 'Namespaces', Layers],
            ['services', 'Services', Box],
            ['containers', 'Containers (Pods)', Box],
            ['images', 'Images', Tag],
            ['jobs', 'Jobs (Queue)', ListOrdered],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setResTab(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                resTab === key ? 'bg-violetAccent text-white' : 'bg-panel border border-borderCol text-muted hover:text-txt'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => { setSearch('status:restarting'); setResTab('containers'); }}
            className="text-[11px] font-mono px-2 py-1 rounded bg-panelAlt border border-borderCol text-degraded hover:border-degraded"
          >
            Saved: Restarting
          </button>
          <button
            onClick={() => { setSearch('service:api'); setResTab('containers'); }}
            className="text-[11px] font-mono px-2 py-1 rounded bg-panelAlt border border-borderCol text-cyanGlow hover:border-cyanGlow"
          >
            Saved: API Tier
          </button>
          <button
            onClick={exportCsv}
            className="text-[11px] font-mono px-2 py-1 rounded bg-panelAlt border border-borderCol text-txt hover:border-violetAccent flex items-center gap-1"
          >
            <Download className="w-3 h-3" /> CSV
          </button>
          <button
            onClick={() => { setSearch(''); setFacetStatus(''); setFacetService(''); setFacetNs(''); }}
            className="text-[11px] font-mono px-2 py-1 rounded bg-panelAlt border border-borderCol text-muted hover:text-txt"
          >
            Reset Filters
          </button>
        </div>
      </div>

      {resTab === 'clusters' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {snapshot.clusters.map((cl) => (
            <div key={cl.name} className="p-5 rounded-xl bg-panel border border-borderCol space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-base text-txt">{cl.name}</span>
                <span className={`px-2 py-0.5 rounded-full text-xs font-mono ${cl.status === 'healthy' ? 'bg-healthy/15 text-healthy' : 'bg-degraded/15 text-degraded'}`}>
                  {cl.status}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="p-2.5 rounded bg-panelAlt"><div className="text-muted">Namespaces</div><div className="text-base font-semibold mt-0.5 text-txt">{cl.namespaces.length}</div></div>
                <div className="p-2.5 rounded bg-panelAlt"><div className="text-muted">Services</div><div className="text-base font-semibold mt-0.5 text-txt">{cl.services}</div></div>
                <div className="p-2.5 rounded bg-panelAlt"><div className="text-muted">Containers</div><div className="text-base font-semibold mt-0.5 text-txt">{cl.containers}</div></div>
                <div className="p-2.5 rounded bg-panelAlt"><div className="text-muted">Avg CPU</div><div className="text-base font-semibold mt-0.5 text-txt">{cl.cpu_pct}%</div></div>
                <div className="p-2.5 rounded bg-panelAlt"><div className="text-muted">Avg Mem</div><div className="text-base font-semibold mt-0.5 text-txt">{cl.mem_pct}%</div></div>
                <div className="p-2.5 rounded bg-panelAlt"><div className="text-muted">Restarts</div><div className="text-base font-semibold mt-0.5 text-txt">{cl.restarts}</div></div>
              </div>
            </div>
          ))}
        </div>
      )}

      {resTab === 'namespaces' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {['sentinel-prod', 'sentinel-twin'].map((ns) => {
            const list = snapshot.containers.filter((c) => c.namespace === ns);
            const healthy = list.filter((c) => c.health === 'healthy').length;
            const avgCpu = list.reduce((a, c) => a + c.cpu_pct, 0) / Math.max(1, list.length);
            const avgMem = list.reduce((a, c) => a + c.mem_pct, 0) / Math.max(1, list.length);
            return (
              <div key={ns} className="p-5 rounded-xl bg-panel border border-borderCol space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-base font-bold text-txt">{ns}</span>
                  <span className="text-xs font-mono px-2 py-0.5 rounded bg-panelAlt border border-borderCol text-cyanGlow">
                    {ns === 'sentinel-twin' ? 'Isolated Rehearsal Twin' : 'Authoritative Production'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-3 text-xs font-mono">
                  <div className="p-3 rounded bg-panelAlt"><div className="text-muted">Healthy</div><div className="text-base font-bold text-healthy mt-1">{healthy}/{list.length}</div></div>
                  <div className="p-3 rounded bg-panelAlt"><div className="text-muted">Avg CPU</div><div className="text-base font-bold text-txt mt-1">{avgCpu.toFixed(1)}%</div></div>
                  <div className="p-3 rounded bg-panelAlt"><div className="text-muted">Avg Mem</div><div className="text-base font-bold text-txt mt-1">{avgMem.toFixed(1)}%</div></div>
                </div>
                <button
                  onClick={() => { setFacetNs(ns); setResTab('containers'); }}
                  className="px-3 py-1.5 rounded-lg bg-violetAccent text-white text-xs font-medium hover:opacity-90"
                >
                  Inspect {list.length} Containers in {ns}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {resTab === 'services' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {['gateway', 'api', 'db', 'worker'].map((svc) => {
            const prod = snapshot.containers.filter((c) => c.namespace === 'sentinel-prod' && c.service === svc);
            const first = prod[0];
            return (
              <div key={svc} className="p-4 rounded-xl bg-panel border border-borderCol space-y-2.5">
                <div className="flex items-center justify-between font-mono">
                  <span className="text-sm font-bold text-txt uppercase">{svc}</span>
                  <span className={`text-[11px] px-2 py-0.5 rounded ${first?.health === 'healthy' ? 'bg-healthy/15 text-healthy' : 'bg-degraded/15 text-degraded'}`}>
                    {first?.health || 'healthy'}
                  </span>
                </div>
                <div className="text-xs font-mono text-muted space-y-1">
                  <div>Replicas: <strong className="text-txt">{prod.length}</strong></div>
                  <div>Image Tag: <strong className="text-txt">{first?.image_tag}</strong></div>
                  <div>p95: <strong className="text-txt">{first?.p95_ms.toFixed(1)} ms</strong></div>
                  <div>Error Rate: <strong className="text-txt">{((first?.error_rate || 0) * 100).toFixed(2)}%</strong></div>
                </div>
                {first && (
                  <button
                    onClick={() => onSelectContainer(first)}
                    className="w-full py-1.5 rounded bg-panelAlt border border-borderCol text-xs font-medium text-txt hover:border-violetAccent"
                  >
                    Inspect Deployment
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {resTab === 'images' && (
        <div className="rounded-xl bg-panel border border-borderCol overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-panelAlt text-muted">
              <tr>
                <th className="px-4 py-2.5">Image</th>
                <th className="px-4 py-2.5">Service</th>
                <th className="px-4 py-2.5">Active Containers</th>
                <th className="px-4 py-2.5">Namespaces</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderCol">
              {uniqueImages.map(([img, list]) => (
                <tr key={img} className="hover:bg-panelAlt/40">
                  <td className="px-4 py-2.5 font-semibold text-txt">{img}</td>
                  <td className="px-4 py-2.5 text-muted">{list[0].service}</td>
                  <td className="px-4 py-2.5 text-txt">{list.length}</td>
                  <td className="px-4 py-2.5 text-cyanGlow">{Array.from(new Set(list.map((c) => c.namespace))).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {resTab === 'jobs' && (
        <div className="rounded-xl bg-panel border border-borderCol overflow-hidden">
          <div className="px-4 py-3 border-b border-borderCol flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-txt">Worker Queue &amp; Quarantined Jobs (q_ items)</div>
            <div className="text-xs font-mono text-muted">
              Created: {snapshot.prod_metrics?.jobs_created} · Processed: {snapshot.prod_metrics?.jobs_processed} · Quarantined: {snapshot.prod_metrics?.jobs_quarantined} · Pending: {snapshot.prod_metrics?.queue_depth}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-panelAlt text-muted font-mono">
                <tr>
                  <th className="px-4 py-2.5">Idempotency Key</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Attempts</th>
                  <th className="px-4 py-2.5">Reason / Error</th>
                  <th className="px-4 py-2.5">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderCol font-mono">
                {snapshot.queue_rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-panelAlt/40">
                    <td className="px-4 py-2 text-txt">{row.idempotency_key}</td>
                    <td className="px-4 py-2">
                      <span className={`px-1.5 py-0.5 rounded text-[11px] ${row.status === 'processed' ? 'bg-healthy/15 text-healthy' : row.status === 'quarantined' ? 'bg-violetAccent/20 text-violetAccent' : 'bg-critical/15 text-critical'}`}>
                        {row.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-txt">{row.attempts ?? '—'}</td>
                    <td className="px-4 py-2 text-muted">{row.reason || row.last_error || '—'}</td>
                    <td className="px-4 py-2 text-muted">{row.quarantined_at || row.processed_at || row.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {resTab === 'containers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <aside className="lg:col-span-3 p-4 rounded-xl bg-panel border border-borderCol space-y-4 h-fit">
            <div className="text-xs font-semibold text-txt uppercase tracking-wider">Facets</div>
            <div>
              <div className="text-[11px] font-semibold text-muted mb-1.5">Namespace</div>
              {['sentinel-prod', 'sentinel-twin'].map((ns) => (
                <button
                  key={ns}
                  onClick={() => setFacetNs(facetNs === ns ? '' : ns)}
                  className={`w-full flex justify-between items-center px-2 py-1 rounded text-xs font-mono ${facetNs === ns ? 'bg-violetAccent/20 text-txt font-semibold' : 'text-muted hover:text-txt'}`}
                >
                  <span>{ns}</span>
                  <span>{snapshot.containers.filter((c) => c.namespace === ns).length}</span>
                </button>
              ))}
            </div>

            <div>
              <div className="text-[11px] font-semibold text-muted mb-1.5">Status</div>
              {Object.entries(statusCounts).map(([st, cnt]) => (
                <button
                  key={st}
                  onClick={() => setFacetStatus(facetStatus === st ? '' : st)}
                  className={`w-full flex justify-between items-center px-2 py-1 rounded text-xs font-mono ${facetStatus === st ? 'bg-violetAccent/20 text-txt font-semibold' : 'text-muted hover:text-txt'}`}
                >
                  <span>{st}</span>
                  <span>{cnt}</span>
                </button>
              ))}
            </div>

            <div>
              <div className="text-[11px] font-semibold text-muted mb-1.5">Service</div>
              {Object.entries(serviceCounts).map(([svc, cnt]) => (
                <button
                  key={svc}
                  onClick={() => setFacetService(facetService === svc ? '' : svc)}
                  className={`w-full flex justify-between items-center px-2 py-1 rounded text-xs font-mono ${facetService === svc ? 'bg-violetAccent/20 text-txt font-semibold' : 'text-muted hover:text-txt'}`}
                >
                  <span>{svc}</span>
                  <span>{cnt}</span>
                </button>
              ))}
            </div>
          </aside>

          <div className="lg:col-span-9 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter with tags: service:api status:restarting namespace:sentinel-prod"
                  className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-panel border border-borderCol text-xs font-mono text-txt focus:outline-none focus:border-violetAccent"
                />
              </div>
              <button
                onClick={() => setShowNetCols((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono flex items-center gap-1 ${showNetCols ? 'bg-violetAccent/15 border-violetAccent text-txt' : 'bg-panel border-borderCol text-muted'}`}
              >
                <Columns className="w-3.5 h-3.5" /> +Net/Uptime
              </button>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-muted">Group</span>
                <select
                  value={groupBy}
                  onChange={(e) => setGroupBy(e.target.value as GroupBy)}
                  className="px-2.5 py-1.5 rounded-lg bg-panel border border-borderCol text-xs text-txt"
                >
                  <option value="none">None</option>
                  <option value="namespace">Namespace</option>
                  <option value="service">Service</option>
                  <option value="status">Status</option>
                  <option value="image_tag">Image tag</option>
                </select>
              </div>
            </div>

            <div className="rounded-xl bg-panel border border-borderCol overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-panelAlt border-b border-borderCol sticky top-0 text-[11px] font-semibold text-muted uppercase">
                  {table.getHeaderGroups().map((hg) => (
                    <tr key={hg.id}>
                      {hg.headers.map((h) => (
                        <th
                          key={h.id}
                          onClick={h.column.getToggleSortingHandler()}
                          className="px-3 py-2.5 cursor-pointer select-none whitespace-nowrap hover:text-txt"
                        >
                          {flexRender(h.column.columnDef.header, h.getContext())}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody className="divide-y divide-borderCol text-xs">
                  {groupedRows.map(([grpName, rows]) => {
                    const isCol = collapsed[grpName];
                    return (
                      <React.Fragment key={grpName}>
                        {groupBy !== 'none' && (
                          <tr
                            onClick={() => setCollapsed((p) => ({ ...p, [grpName]: !p[grpName] }))}
                            className="bg-panelAlt/60 cursor-pointer hover:bg-panelAlt"
                          >
                            <td colSpan={columns.length} className="px-3 py-2 font-mono font-semibold text-txt">
                              <div className="flex items-center gap-2">
                                {isCol ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                <span>{grpName}</span>
                                <span className="text-muted font-normal">({rows.length} containers)</span>
                              </div>
                            </td>
                          </tr>
                        )}
                        {!isCol &&
                          rows.map((row) => (
                            <tr
                              key={row.id}
                              onClick={() => onSelectContainer(row.original)}
                              className="hover:bg-violetAccent/10 cursor-pointer transition-colors"
                            >
                              {row.getVisibleCells().map((cell) => (
                                <td key={cell.id} className="px-3 py-2.5 whitespace-nowrap">
                                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                </td>
                              ))}
                            </tr>
                          ))}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
