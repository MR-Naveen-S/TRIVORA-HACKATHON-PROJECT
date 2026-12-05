import React, { useMemo, useState } from 'react';
import { ZoomIn, ZoomOut, Maximize2, ShieldCheck, Eye, Layers } from 'lucide-react';
import { ContainerInfo, SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  envFilter: 'prod' | 'twin' | 'both';
  onSelectContainer: (c: ContainerInfo) => void;
  compact?: boolean;
}

type ColorBy = 'status' | 'cpu' | 'mem' | 'restarts' | 'p95' | 'error' | 'incident';
type GroupBy = 'namespace' | 'service' | 'status' | 'image';
type SizeBy = 'equal' | 'cpu_limit' | 'mem_limit';

function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}

function colorForContainer(c: ContainerInfo, mode: ColorBy): string {
  if (mode === 'status') {
    if (c.status === 'exited' || c.health === 'unhealthy') return '#EF4444';
    if (c.status === 'restarting' || c.health === 'degraded') return '#F59E0B';
    return c.namespace === 'sentinel-twin' ? '#38BDF8' : '#10B981';
  }
  if (mode === 'cpu') {
    if (c.cpu_pct > 75) return '#EF4444';
    if (c.cpu_pct > 45) return '#F59E0B';
    return '#10B981';
  }
  if (mode === 'mem') {
    if (c.mem_pct > 75) return '#EF4444';
    if (c.mem_pct > 50) return '#F59E0B';
    return '#10B981';
  }
  if (mode === 'restarts') {
    if (c.restarts >= 3) return '#EF4444';
    if (c.restarts >= 1) return '#F59E0B';
    return '#10B981';
  }
  if (mode === 'p95') {
    if (c.p95_ms > 200) return '#EF4444';
    if (c.p95_ms > 90) return '#F59E0B';
    return '#10B981';
  }
  if (mode === 'error') {
    if (c.error_rate > 0.1) return '#EF4444';
    if (c.error_rate > 0.02) return '#F59E0B';
    return '#10B981';
  }
  if (mode === 'incident') {
    if (c.is_root_candidate) return '#EF4444';
    if (c.is_affected_downstream) return '#F59E0B';
    return '#10B981';
  }
  return '#10B981';
}

export const ClusterMapView: React.FC<Props> = ({ snapshot, envFilter, onSelectContainer, compact = false }) => {
  const [colorBy, setColorBy] = useState<ColorBy>('status');
  const [groupBy, setGroupBy] = useState<GroupBy>('namespace');
  const [sizeBy, setSizeBy] = useState<SizeBy>('equal');
  const [tagFilter, setTagFilter] = useState('');
  const [zoom, setZoom] = useState(1);
  const [showLabels, setShowLabels] = useState(true);
  const [showIsolationModal, setShowIsolationModal] = useState(false);
  const [hovered, setHovered] = useState<{ c: ContainerInfo; x: number; y: number } | null>(null);

  const filtered = useMemo(() => {
    return snapshot.containers
      .filter((c) => {
        if (envFilter === 'prod' && c.namespace !== 'sentinel-prod') return false;
        if (envFilter === 'twin' && c.namespace !== 'sentinel-twin') return false;
        if (!tagFilter.trim()) return true;
        const terms = tagFilter.trim().toLowerCase().split(/\s+/);
        return terms.every((t) => {
          if (t.includes(':')) {
            const [k, v] = t.split(':', 2);
            if (k === 'service') return c.service.toLowerCase().includes(v);
            if (k === 'status') return c.status.toLowerCase().includes(v) || c.health.toLowerCase().includes(v);
            if (k === 'namespace' || k === 'env') return c.namespace.toLowerCase().includes(v);
            if (k === 'image') return c.image_tag.toLowerCase().includes(v);
          }
          return c.name.toLowerCase().includes(t) || c.service.toLowerCase().includes(t);
        });
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [snapshot.containers, envFilter, tagFilter]);

  const counts = useMemo(() => {
    const root = filtered.filter((c) => c.is_root_candidate).length;
    const affected = filtered.filter((c) => c.is_affected_downstream).length;
    const unhealthy = filtered.filter((c) => c.health !== 'healthy' || c.status !== 'running').length;
    const healthy = filtered.length - unhealthy;
    return { root, affected, unhealthy, healthy };
  }, [filtered]);

  const groups = useMemo(() => {
    const map = new Map<string, ContainerInfo[]>();
    for (const c of filtered) {
      const key =
        groupBy === 'namespace'
          ? c.namespace
          : groupBy === 'service'
          ? c.service
          : groupBy === 'status'
          ? c.status
          : c.image_tag;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(c);
    }
    return Array.from(map.entries());
  }, [filtered, groupBy]);

  const layout = useMemo(() => {
    const groupLayouts: Array<{
      label: string;
      x: number;
      y: number;
      w: number;
      h: number;
      items: Array<{ c: ContainerInfo; cx: number; cy: number; r: number }>;
    }> = [];

    let curX = 24;
    const baseY = 20;
    const cols = groups.length <= 2 ? 4 : 2;
    const hexSpacingX = 96;
    const hexSpacingY = 86;

    for (const [label, items] of groups) {
      const sortedItems = [...items].sort((a, b) => a.service.localeCompare(b.service) || a.id.localeCompare(b.id));
      const actualCols = Math.min(cols, Math.max(2, sortedItems.length));
      const rows = Math.max(1, Math.ceil(sortedItems.length / actualCols));
      const boxW = Math.max(300, actualCols * hexSpacingX + 76);
      const boxH = Math.max(220, rows * hexSpacingY + 100);

      const placed = sortedItems.map((c, idx) => {
        const col = idx % actualCols;
        const row = Math.floor(idx / actualCols);
        const offsetX = row % 2 === 1 ? hexSpacingX * 0.45 : 0;
        const cx = curX + 72 + col * hexSpacingX + offsetX;
        const cy = baseY + 96 + row * hexSpacingY;
        let r = 36;
        if (sizeBy === 'cpu_limit') r = c.cpu_limit >= 50 ? 39 : 31;
        if (sizeBy === 'mem_limit') r = c.mem_limit_mb >= 256 ? 39 : 31;
        return { c, cx, cy, r };
      });

      groupLayouts.push({ label, x: curX, y: baseY, w: boxW, h: boxH, items: placed });
      curX += boxW + 24;
    }

    const maxH = Math.max(260, ...groupLayouts.map((g) => g.y + g.h + 20));
    return { groups: groupLayouts, totalWidth: Math.max(680, curX + 8), totalHeight: maxH };
  }, [groups, sizeBy]);

  const latestReh = snapshot.active_incident?.rehearsal || snapshot.incidents[0]?.rehearsal;

  return (
    <div className="space-y-3">
      {/* Control Toolbar */}
      <div className="p-3 rounded-xl bg-panel border border-borderCol flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted">Group</span>
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as GroupBy)}
              className="px-2 py-1 rounded bg-panelAlt border border-borderCol text-txt text-xs"
            >
              <option value="namespace">Namespace (Prod / Twin)</option>
              <option value="service">Service</option>
              <option value="status">Status</option>
              <option value="image">Image Tag</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted">Color</span>
            <select
              value={colorBy}
              onChange={(e) => setColorBy(e.target.value as ColorBy)}
              className="px-2 py-1 rounded bg-panelAlt border border-borderCol text-txt text-xs"
            >
              <option value="status">Status / Health</option>
              <option value="cpu">CPU %</option>
              <option value="mem">Memory %</option>
              <option value="restarts">Restarts</option>
              <option value="p95">Latency p95</option>
              <option value="error">Error Rate</option>
              <option value="incident">Incident Impact</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted">Size</span>
            <select
              value={sizeBy}
              onChange={(e) => setSizeBy(e.target.value as SizeBy)}
              className="px-2 py-1 rounded bg-panelAlt border border-borderCol text-txt text-xs"
            >
              <option value="equal">Equal</option>
              <option value="cpu_limit">CPU Limit</option>
              <option value="mem_limit">Memory Limit</option>
            </select>
          </div>
          <input
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            placeholder="Filter: service:api status:restarting"
            className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-txt text-xs font-mono w-52"
          />
          {tagFilter && (
            <button onClick={() => setTagFilter('')} className="px-2 py-1 rounded bg-panelAlt border border-borderCol text-xs text-muted hover:text-txt">
              Clear
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setShowLabels((v) => !v)}
            className={`px-2 py-1 rounded border text-xs font-mono flex items-center gap-1 ${showLabels ? 'bg-violetAccent/15 border-violetAccent text-txt' : 'bg-panelAlt border-borderCol text-muted'}`}
          >
            <Eye className="w-3 h-3" /> Labels
          </button>
          <button
            onClick={() => setShowIsolationModal((v) => !v)}
            className="px-2 py-1 rounded bg-panelAlt border border-borderCol text-xs font-mono text-cyanGlow hover:border-cyanGlow flex items-center gap-1"
          >
            <ShieldCheck className="w-3 h-3" /> Twin Isolation
          </button>
          <button onClick={() => setZoom((z) => Math.max(0.75, z - 0.15))} className="p-1.5 rounded bg-panelAlt border border-borderCol text-muted hover:text-txt" title="Zoom out">
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button onClick={() => setZoom(1)} className="px-2 py-1 rounded bg-panelAlt border border-borderCol text-xs font-mono text-muted hover:text-txt flex items-center gap-1">
            <Maximize2 className="w-3 h-3" /> Fit
          </button>
          <button onClick={() => setZoom((z) => Math.min(1.5, z + 0.15))} className="p-1.5 rounded bg-panelAlt border border-borderCol text-muted hover:text-txt" title="Zoom in">
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Twin Isolation Detail Banner */}
      {showIsolationModal && (
        <div className="p-3 rounded-xl bg-panel border border-cyanGlow/50 text-xs font-mono flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-cyanGlow">Twin Isolation Guard:</span>
            {Object.entries(latestReh?.isolation_checks || {
              different_namespace: true,
              different_state_dir: true,
              no_shared_db_or_queue: true,
              no_shared_writable_mount: true,
              no_route_to_prod_hosts: true,
            }).map(([k, ok]) => (
              <span key={k} className={`px-2 py-0.5 rounded ${ok ? 'bg-healthy/15 text-healthy' : 'bg-critical/15 text-critical'}`}>
                {k}: {String(ok)}
              </span>
            ))}
          </div>
          <button onClick={() => setShowIsolationModal(false)} className="text-muted hover:text-txt">Dismiss</button>
        </div>
      )}

      {/* Summary & Legend Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#10B981] inline-block" /> Prod Healthy ({counts.healthy})</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#38BDF8] inline-block" /> Twin Isolated</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B] inline-block" /> Degraded / Restarting</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#EF4444] inline-block" /> Critical / Root ({counts.root})</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm border-2 border-cyanGlow inline-block" /> Problem Ring</span>
        </div>
        <div className="font-mono text-[11px]">Click any hexagon container to open Resource Drawer</div>
      </div>

      {/* SVG Honeycomb Map */}
      <div className="relative rounded-xl bg-panel border border-borderCol overflow-auto p-3">
        <svg
          viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
          style={{ width: `${100 * zoom}%`, minHeight: compact ? '250px' : '340px' }}
          className="mx-auto select-none block"
        >
          <defs>
            <filter id="cyanProblemGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="var(--cyan)" floodOpacity="0.95" />
            </filter>
          </defs>

          {layout.groups.map((grp) => {
            const isTwin = grp.label === 'sentinel-twin';
            return (
              <g key={grp.label}>
                <rect
                  x={grp.x}
                  y={grp.y}
                  width={grp.w}
                  height={grp.h}
                  rx={14}
                  fill={isTwin ? 'rgba(56, 189, 248, 0.05)' : 'rgba(124, 92, 255, 0.04)'}
                  stroke={isTwin ? 'var(--cyan)' : 'var(--border)'}
                  strokeDasharray={isTwin ? '6 4' : undefined}
                  strokeWidth={1.5}
                />
                <text x={grp.x + 14} y={grp.y + 24} fill="var(--text)" fontSize={13} fontWeight={700} fontFamily="JetBrains Mono, monospace">
                  {grp.label}
                </text>
                <text x={grp.x + grp.w - 14} y={grp.y + 24} textAnchor="end" fill="var(--muted)" fontSize={10.5} fontFamily="JetBrains Mono, monospace">
                  {grp.items.length} pods {isTwin ? '· TWIN' : '· PROD'}
                </text>

                {grp.items.map(({ c, cx, cy, r }) => {
                  const fill = colorForContainer(c, colorBy);
                  const isProblem = c.health !== 'healthy' || c.status !== 'running' || Boolean(c.incident_id);
                  const isRoot = Boolean(c.is_root_candidate);
                  const isAffected = Boolean(c.is_affected_downstream);
                  const activeStage = c.active_stage;

                  return (
                    <g
                      key={c.id}
                      className="cursor-pointer"
                      onClick={() => onSelectContainer(c)}
                      onMouseEnter={() => setHovered({ c, x: cx, y: cy })}
                      onMouseLeave={() => setHovered(null)}
                    >
                      {isProblem && (
                        <polygon
                          points={hexPoints(cx, cy, r + 6)}
                          fill="none"
                          stroke={isRoot ? 'var(--cyan)' : isAffected ? 'var(--degraded)' : 'var(--cyan)'}
                          strokeWidth={isRoot ? 3 : 2}
                          strokeDasharray={isAffected && !isRoot ? '5 3' : undefined}
                          filter="url(#cyanProblemGlow)"
                          className={isRoot ? 'hex-pulse' : undefined}
                        />
                      )}

                      {activeStage && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={r + 10}
                          fill="none"
                          stroke="var(--violet)"
                          strokeWidth={2.5}
                          strokeDasharray="36 18"
                        />
                      )}

                      <polygon
                        points={hexPoints(cx, cy, r)}
                        fill={fill}
                        fillOpacity={0.88}
                        stroke="var(--panel)"
                        strokeWidth={2.5}
                      />

                      {showLabels && (
                        <>
                          <text x={cx} y={cy - 2} textAnchor="middle" fill="#0F172A" fontSize={11} fontWeight={800} fontFamily="JetBrains Mono, monospace">
                            {c.service.toUpperCase()}
                          </text>
                          <text x={cx} y={cy + 12} textAnchor="middle" fill="#0F172A" fontSize={9.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">
                            {c.namespace === 'sentinel-twin' ? 'TWIN' : c.image_tag}
                          </text>
                        </>
                      )}

                      {c.status === 'restarting' && (
                        <g transform={`translate(${cx + 15}, ${cy - 24})`}>
                          <circle r={9} fill="var(--panel)" stroke="var(--degraded)" strokeWidth={1.8} />
                          <text x={0} y={3.5} textAnchor="middle" fill="var(--degraded)" fontSize={10} fontWeight={800}>↻</text>
                        </g>
                      )}
                      {c.status === 'exited' && (
                        <g transform={`translate(${cx + 15}, ${cy - 24})`}>
                          <circle r={9} fill="var(--panel)" stroke="var(--critical)" strokeWidth={1.8} />
                          <text x={0} y={3.5} textAnchor="middle" fill="var(--critical)" fontSize={10} fontWeight={800}>↓</text>
                        </g>
                      )}
                      {c.health === 'degraded' && c.status === 'running' && (
                        <g transform={`translate(${cx + 15}, ${cy - 24})`}>
                          <circle r={9} fill="var(--panel)" stroke="var(--degraded)" strokeWidth={1.8} />
                          <text x={0} y={3.5} textAnchor="middle" fill="var(--degraded)" fontSize={10} fontWeight={800}>!</text>
                        </g>
                      )}
                      {activeStage && (
                        <text x={cx} y={cy + r + 15} textAnchor="middle" fill="var(--cyan)" fontSize={9} fontWeight={700} fontFamily="JetBrains Mono, monospace">
                          {activeStage}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>

        {/* Live Hover Inspector Strip */}
        <div className="mt-2.5 p-2.5 rounded-lg bg-panelAlt border border-borderCol text-xs flex flex-wrap items-center justify-between gap-3 font-mono">
          {hovered ? (
            <>
              <div>
                <span className="font-semibold text-txt">{hovered.c.name}</span>{' '}
                <span className="text-muted">({hovered.c.namespace})</span>
              </div>
              <div className="flex flex-wrap gap-4 tabular-nums">
                <span>Status: <strong className="text-txt">{hovered.c.status}</strong></span>
                <span>CPU: <strong className="text-txt">{hovered.c.cpu_pct.toFixed(1)}%</strong></span>
                <span>Mem: <strong className="text-txt">{hovered.c.mem_mb.toFixed(0)}MB</strong></span>
                <span>Restarts: <strong className="text-txt">{hovered.c.restarts}</strong></span>
                <span>p95: <strong className="text-txt">{hovered.c.p95_ms.toFixed(1)}ms</strong></span>
                <span>Err: <strong className="text-txt">{(hovered.c.error_rate * 100).toFixed(2)}%</strong></span>
                {hovered.c.incident_id && <span className="text-cyanGlow font-bold">Incident: {hovered.c.incident_id}</span>}
              </div>
            </>
          ) : (
            <div className="text-muted flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-violetAccent" />
              <span>Hover any hexagon for live CPU/Mem/p95 telemetry, or click to inspect YAML, logs &amp; events.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
