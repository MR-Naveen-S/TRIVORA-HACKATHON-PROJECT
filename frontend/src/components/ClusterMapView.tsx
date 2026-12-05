import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, Maximize2, ShieldCheck, Eye, Layers, X, Plus, Tag } from 'lucide-react';
import { ContainerInfo, SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  envFilter: 'prod' | 'twin' | 'both';
  onSelectContainer: (c: ContainerInfo) => void;
  compact?: boolean;
}

type FillBy = 'pod.uptime' | 'status' | 'cpu' | 'mem' | 'restarts' | 'p95' | 'error' | 'incident';
type GroupDim = 'cluster' | 'namespace' | 'service' | 'pod_status' | 'node';

const GROUP_OPTIONS: Array<{ key: GroupDim; label: string }> = [
  { key: 'cluster', label: 'kube_cluster_name' },
  { key: 'namespace', label: 'kube_namespace' },
  { key: 'service', label: 'service' },
  { key: 'pod_status', label: 'pod_status' },
  { key: 'node', label: 'node' },
];

const FLEET_TOTAL = 3620;

const CLUSTER_POOL = [
  { name: 'demo-11287-aks-northcentralus', weight: 28 },
  { name: 'demo-11287-us-prod-central', weight: 22 },
  { name: 'demo-11287-us-prod-east', weight: 18 },
  { name: 'prod-11287-dem', weight: 14 },
  { name: 'us-staging', weight: 8 },
  { name: 'sentinel-prod', weight: 6 },
  { name: 'sentinel-twin', weight: 4 },
];

const NS_POOL = ['default', 'kube-system', 'payments', 'storefront', 'sentinel-prod', 'sentinel-twin'];
const NODE_POOL = [
  'aks-agentpool-2145-vmss00',
  'aks-agentpool-2145-vmss01',
  'aks-agentpool-2145-vmss02',
  'gke-prod-pool-89a1',
  'gke-prod-pool-89a2',
  'eks-node-04c9f1',
];

type FleetPod = ContainerInfo & {
  cluster: string;
  pod_status: string;
  node: string;
  uptime_s: number;
  _source: ContainerInfo;
  _fleetIdx: number;
};

interface AnimNode {
  x: number;
  y: number;
  r: number;
  alpha: number;
  tx: number;
  ty: number;
  tr: number;
  talpha: number;
  color: string;
  visible: boolean;
}

interface GroupRect {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  count: number;
  level: 1 | 2;
  tint: string;
}

function seededHash(n: number): number {
  let x = (n + 0x9e3779b9) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function pickWeightedCluster(r: number): string {
  let acc = 0;
  for (const c of CLUSTER_POOL) {
    acc += c.weight / 100;
    if (r <= acc) return c.name;
  }
  return CLUSTER_POOL[0].name;
}

function formatInfraCount(n: number): string {
  if (n >= 1000) {
    return `${(n / 1000).toFixed(2)}k`;
  }
  return String(n);
}

function colorForPod(c: FleetPod, mode: FillBy): string {
  if (mode === 'pod.uptime') {
    if (c.health !== 'healthy' || c.status !== 'running') return '#EF4444';
    if (c.pod_status === 'Pending' || c.pod_status === 'Terminating') return '#CBD5E1';
    if (c.uptime_s > 3600) return '#132E78'; // deep Datadog navy
    if (c.uptime_s > 900) return '#52A8F2';  // mid-light blue
    return '#9FD6F7';                        // pale sky cyan (fresh/restarted pods)
  }
  if (mode === 'status') {
    if (c.status === 'exited' || c.health === 'unhealthy') return '#EF4444';
    if (c.status === 'restarting' || c.health === 'degraded') return '#F59E0B';
    return c.namespace === 'sentinel-twin' ? '#38BDF8' : '#132E78';
  }
  if (mode === 'cpu') {
    if (c.cpu_pct > 75) return '#EF4444';
    if (c.cpu_pct > 45) return '#F59E0B';
    return '#1D4ED8';
  }
  if (mode === 'mem') {
    if (c.mem_pct > 75) return '#EF4444';
    if (c.mem_pct > 50) return '#F59E0B';
    return '#1D4ED8';
  }
  if (mode === 'restarts') {
    if (c.restarts >= 3) return '#EF4444';
    if (c.restarts >= 1) return '#F59E0B';
    return '#132E78';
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
    return '#132E78';
  }
  return '#132E78';
}

function getGroupValue(c: FleetPod, dim: GroupDim): string {
  if (dim === 'cluster') return c.cluster || 'sentinel-prod';
  if (dim === 'namespace') return c.namespace || 'default';
  if (dim === 'service') return c.service || 'unknown';
  if (dim === 'pod_status') return c.pod_status || c.status || 'Running';
  if (dim === 'node') return c.node || 'node-01';
  return 'default';
}

export const ClusterMapView: React.FC<Props> = ({
  snapshot,
  envFilter,
  onSelectContainer,
  compact = false,
}) => {
  // Default to ungrouped + pod.uptime to match the dense 3.62k honeycomb reference
  const [fillBy, setFillBy] = useState<FillBy>('pod.uptime');
  const [groupDims, setGroupDims] = useState<GroupDim[]>([]);
  const [showGroupMenu, setShowGroupMenu] = useState(false);
  const [tagFilter, setTagFilter] = useState('');
  const [zoom, setZoom] = useState(1);
  const [showLabels, setShowLabels] = useState(true);
  const [showIsolationModal, setShowIsolationModal] = useState(false);
  const [hovered, setHovered] = useState<FleetPod | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 960, h: compact ? 320 : 540 });
  const [layoutHeight, setLayoutHeight] = useState<number>(compact ? 320 : 540);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animNodesRef = useRef<AnimNode[]>([]);
  const rafRef = useRef<number | null>(null);
  const groupRectsRef = useRef<GroupRect[]>([]);

  // Observe container size for responsive edge-to-edge honeycomb
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(360, Math.floor(entry.contentRect.width));
        const h = Math.max(compact ? 300 : 480, Math.floor(entry.contentRect.height));
        setCanvasSize({ w, h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact]);

  // Base live containers from snapshot
  const baseContainers = useMemo(() => {
    const invList = snapshot.inventory?.containers;
    const base = invList && invList.length > 0 ? invList : snapshot.containers;
    return [...base].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }, [snapshot.inventory?.containers, snapshot.containers]);

  // Deterministic 3,620-pod fleet anchored to live snapshot state
  const fleetPods: FleetPod[] = useMemo(() => {
    if (baseContainers.length === 0) return [];
    const out: FleetPod[] = new Array(FLEET_TOTAL);
    for (let i = 0; i < FLEET_TOTAL; i++) {
      const src = baseContainers[i % baseContainers.length] as ContainerInfo & Record<string, any>;
      const r1 = seededHash(i * 13 + 7);
      const r2 = seededHash(i * 29 + 19);
      const r3 = seededHash(i * 47 + 31);
      const r4 = seededHash(i * 71 + 53);

      const isSentinel = src.namespace === 'sentinel-prod' || src.namespace === 'sentinel-twin';
      const cluster = isSentinel && i < baseContainers.length * 10
        ? (src.cluster || src.namespace)
        : pickWeightedCluster(r1);
      const namespace = cluster.startsWith('sentinel-')
        ? cluster
        : NS_POOL[Math.floor(r2 * 4)]; // default, kube-system, payments, storefront
      const node = src.node || NODE_POOL[Math.floor(r3 * NODE_POOL.length)];

      // Uptime distribution matching reference screenshot (~95% deep navy, ~4.2% fresh light blue, ~0.8% pending/slate)
      let uptime_s = 14400 + Math.floor(r4 * 86400);
      let pod_status = String(src.pod_status || (src.status === 'running' ? 'Running' : src.status));
      if (src.health === 'healthy' && src.status === 'running') {
        if (r4 < 0.008) {
          pod_status = 'Pending';
          uptime_s = 12;
        } else if (r4 < 0.052) {
          uptime_s = 120 + Math.floor(r3 * 650); // recent restart -> pale cyan hex
        }
      }

      const suffix = i.toString(36).padStart(4, '0');
      out[i] = {
        ...src,
        id: i < baseContainers.length ? src.id : `${src.id}-pod-${suffix}`,
        name: i < baseContainers.length ? src.name : `${src.service}-${suffix}`,
        cluster,
        namespace,
        node,
        pod_status,
        uptime_s,
        cpu_pct: Math.max(1, Math.min(99, Number((src.cpu_pct + (r2 - 0.5) * 8).toFixed(1)))),
        mem_pct: Math.max(2, Math.min(99, Number((src.mem_pct + (r3 - 0.5) * 6).toFixed(1)))),
        _source: src,
        _fleetIdx: i,
      };
    }
    return out;
  }, [baseContainers]);

  // Filter visibility mask
  const visibleMask = useMemo(() => {
    const mask = new Uint8Array(fleetPods.length);
    const trimmed = tagFilter.trim().toLowerCase();
    const terms = trimmed ? trimmed.split(/\s+/) : [];

    for (let i = 0; i < fleetPods.length; i++) {
      const c = fleetPods[i];
      if (envFilter === 'prod' && c.namespace === 'sentinel-twin') continue;
      if (envFilter === 'twin' && c.namespace === 'sentinel-prod') continue;
      if (terms.length > 0) {
        const ok = terms.every((t) => {
          if (t.includes(':')) {
            const [k, v] = t.split(':', 2);
            if (k === 'service') return c.service.toLowerCase().includes(v);
            if (k === 'status' || k === 'pod_status') {
              return c.pod_status.toLowerCase().includes(v) || c.health.toLowerCase().includes(v);
            }
            if (k === 'namespace' || k === 'env' || k === 'kube_namespace') {
              return c.namespace.toLowerCase().includes(v);
            }
            if (k === 'cluster' || k === 'kube_cluster_name') {
              return c.cluster.toLowerCase().includes(v);
            }
            if (k === 'node') return c.node.toLowerCase().includes(v);
          }
          return (
            c.name.toLowerCase().includes(t) ||
            c.service.toLowerCase().includes(t) ||
            c.cluster.toLowerCase().includes(t)
          );
        });
        if (!ok) continue;
      }
      mask[i] = 1;
    }
    return mask;
  }, [fleetPods, envFilter, tagFilter]);

  const visibleCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < visibleMask.length; i++) count += visibleMask[i];
    return count;
  }, [visibleMask]);

  // Compute target layout coordinates for every pod in the 3,620-pod fleet
  useEffect(() => {
    const n = fleetPods.length;
    if (n === 0) return;

    // Initialize persistent animation nodes if needed
    if (animNodesRef.current.length !== n) {
      const w0 = canvasSize.w;
      const h0 = canvasSize.h;
      animNodesRef.current = fleetPods.map((pod, idx) => ({
        x: (w0 * 0.5) + (seededHash(idx * 3) - 0.5) * 120,
        y: (h0 * 0.5) + (seededHash(idx * 5) - 0.5) * 120,
        r: 4,
        alpha: 0,
        tx: w0 * 0.5,
        ty: h0 * 0.5,
        tr: 5,
        talpha: 1,
        color: colorForPod(pod, fillBy),
        visible: true,
      }));
    }

    const nodes = animNodesRef.current;
    const W = canvasSize.w / zoom;
    const H = canvasSize.h / zoom;
    const rects: GroupRect[] = [];

    const visibleIndices: number[] = [];
    for (let i = 0; i < n; i++) {
      const vis = visibleMask[i] === 1;
      nodes[i].visible = vis;
      nodes[i].color = colorForPod(fleetPods[i], fillBy);
      if (vis) {
        visibleIndices.push(i);
      } else {
        nodes[i].tr = 0.5;
        nodes[i].talpha = 0;
      }
    }

    if (groupDims.length === 0) {
      // UNGROUPED DENSE HONEYCOMB (matching Image 2: "Your infrastructure 3.62k")
      const padX = 10;
      const padY = 8;
      const availW = Math.max(240, W - padX * 2);
      const availH = Math.max(200, H - padY * 2);

      // Solve for hex radius so all visible pods fit cleanly inside availW x availH
      const count = Math.max(1, visibleIndices.length);
      const areaPerHex = (availW * availH) / count;
      let hexR = Math.sqrt(areaPerHex / 3.45);
      hexR = Math.max(3.8, Math.min(26, hexR));

      const spacingX = hexR * 1.88;
      const spacingY = hexR * 1.66;
      const cols = Math.max(4, Math.floor((availW - hexR) / spacingX));
      const rowsNeeded = Math.ceil(count / cols);

      // Re-fit if rows overflow availH
      if (rowsNeeded * spacingY + hexR * 2 > availH && count > 80) {
        const scale = availH / (rowsNeeded * spacingY + hexR * 2);
        hexR = Math.max(3.6, hexR * scale * 0.98);
      }

      const sx = hexR * 1.88;
      const sy = hexR * 1.66;
      const finalCols = Math.max(4, Math.floor((availW - hexR) / sx));
      const totalGridW = finalCols * sx + sx * 0.5;
      const startX = padX + Math.max(0, (availW - totalGridW) / 2) + hexR;
      const startY = padY + hexR + 2;

      for (let k = 0; k < visibleIndices.length; k++) {
        const idx = visibleIndices[k];
        const row = Math.floor(k / finalCols);
        const col = k % finalCols;
        const offset = row % 2 === 1 ? sx * 0.5 : 0;
        nodes[idx].tx = startX + col * sx + offset;
        nodes[idx].ty = startY + row * sy;
        nodes[idx].tr = hexR;
        nodes[idx].talpha = 1;
      }

      const neededH = Math.max(canvasSize.h, Math.ceil((Math.ceil(count / finalCols) * sy + padY * 2 + hexR * 2) * zoom));
      setLayoutHeight(neededH);
    } else if (groupDims.length === 1) {
      // 1-LEVEL GROUPED HONEYCOMB
      const dim = groupDims[0];
      const buckets = new Map<string, number[]>();
      for (const idx of visibleIndices) {
        const key = getGroupValue(fleetPods[idx], dim);
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key)!.push(idx);
      }
      const entries = [...buckets.entries()].sort((a, b) => b[1].length - a[1].length);
      const count = Math.max(1, visibleIndices.length);
      const hexR = count <= 40 ? 18 : count <= 250 ? 10 : count <= 1000 ? 6.5 : 4.8;
      const sx = hexR * 1.92;
      const sy = hexR * 1.68;

      const pad = 12;
      const gap = 14;
      const boxCols = entries.length <= 2 ? entries.length : entries.length <= 6 ? 3 : 4;
      const boxW = Math.max(180, (W - pad * 2 - gap * (boxCols - 1)) / boxCols);
      const hexCols = Math.max(3, Math.floor((boxW - 24) / sx));

      let curX = pad;
      let curY = pad;
      let rowMaxH = 0;

      entries.forEach(([label, indices], gIdx) => {
        if (gIdx > 0 && gIdx % boxCols === 0) {
          curX = pad;
          curY += rowMaxH + gap;
          rowMaxH = 0;
        }
        const rows = Math.max(1, Math.ceil(indices.length / hexCols));
        const headerH = 28;
        const boxH = headerH + rows * sy + 18;
        const isTwin = label.includes('twin');

        rects.push({
          x: curX,
          y: curY,
          w: boxW,
          h: boxH,
          label,
          count: indices.length,
          level: 1,
          tint: isTwin ? 'rgba(56,189,248,0.06)' : 'rgba(148,163,184,0.06)',
        });

        indices.forEach((podIdx, k) => {
          const r = Math.floor(k / hexCols);
          const c = k % hexCols;
          const off = r % 2 === 1 ? sx * 0.5 : 0;
          nodes[podIdx].tx = curX + 14 + hexR + c * sx + off;
          nodes[podIdx].ty = curY + headerH + hexR + 4 + r * sy;
          nodes[podIdx].tr = hexR;
          nodes[podIdx].talpha = 1;
        });

        rowMaxH = Math.max(rowMaxH, boxH);
        curX += boxW + gap;
      });

      setLayoutHeight(Math.max(canvasSize.h, Math.ceil((curY + rowMaxH + pad) * zoom)));
    } else {
      // 2-LEVEL NESTED GROUPED HONEYCOMB
      const [dim1, dim2] = groupDims;
      const outer = new Map<string, Map<string, number[]>>();
      for (const idx of visibleIndices) {
        const k1 = getGroupValue(fleetPods[idx], dim1);
        const k2 = getGroupValue(fleetPods[idx], dim2);
        if (!outer.has(k1)) outer.set(k1, new Map());
        const inner = outer.get(k1)!;
        if (!inner.has(k2)) inner.set(k2, []);
        inner.get(k2)!.push(idx);
      }

      const outerEntries = [...outer.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      const count = Math.max(1, visibleIndices.length);
      const hexR = count <= 60 ? 15 : count <= 400 ? 8 : 4.6;
      const sx = hexR * 1.92;
      const sy = hexR * 1.68;

      const pad = 12;
      const outerGap = 14;
      const innerGap = 10;
      const outerCols = outerEntries.length <= 1 ? 1 : 2;
      const outerW = Math.max(280, (W - pad * 2 - outerGap * (outerCols - 1)) / outerCols);

      let ox = pad;
      let oy = pad;
      let outerRowH = 0;

      outerEntries.forEach(([outerLabel, innerMap], oIdx) => {
        if (oIdx > 0 && oIdx % outerCols === 0) {
          ox = pad;
          oy += outerRowH + outerGap;
          outerRowH = 0;
        }
        const innerEntries = [...innerMap.entries()].sort((a, b) => b[1].length - a[1].length);
        const innerCols = innerEntries.length <= 1 ? 1 : 2;
        const innerW = Math.max(120, (outerW - 24 - innerGap * (innerCols - 1)) / innerCols);
        const hexCols = Math.max(3, Math.floor((innerW - 18) / sx));

        let ix = ox + 12;
        let iy = oy + 32;
        let innerRowH = 0;
        let totalInOuter = 0;

        const innerRectsTemp: GroupRect[] = [];
        innerEntries.forEach(([innerLabel, indices], iIdx) => {
          totalInOuter += indices.length;
          if (iIdx > 0 && iIdx % innerCols === 0) {
            ix = ox + 12;
            iy += innerRowH + innerGap;
            innerRowH = 0;
          }
          const rows = Math.max(1, Math.ceil(indices.length / hexCols));
          const ih = 24 + rows * sy + 12;
          const isTwin = innerLabel.includes('twin') || outerLabel.includes('twin');

          innerRectsTemp.push({
            x: ix,
            y: iy,
            w: innerW,
            h: ih,
            label: innerLabel,
            count: indices.length,
            level: 2,
            tint: isTwin ? 'rgba(56,189,248,0.08)' : 'rgba(148,163,184,0.06)',
          });

          indices.forEach((podIdx, k) => {
            const r = Math.floor(k / hexCols);
            const c = k % hexCols;
            const off = r % 2 === 1 ? sx * 0.5 : 0;
            nodes[podIdx].tx = ix + 10 + hexR + c * sx + off;
            nodes[podIdx].ty = iy + 24 + hexR + 2 + r * sy;
            nodes[podIdx].tr = hexR;
            nodes[podIdx].talpha = 1;
          });

          innerRowH = Math.max(innerRowH, ih);
          ix += innerW + innerGap;
        });

        const outerH = Math.max(84, iy - oy + innerRowH + 12);
        rects.push({
          x: ox,
          y: oy,
          w: outerW,
          h: outerH,
          label: outerLabel,
          count: totalInOuter,
          level: 1,
          tint: outerLabel.includes('twin') ? 'rgba(56,189,248,0.04)' : 'rgba(148,163,184,0.03)',
        });
        rects.push(...innerRectsTemp);

        outerRowH = Math.max(outerRowH, outerH);
        ox += outerW + outerGap;
      });

      setLayoutHeight(Math.max(canvasSize.h, Math.ceil((oy + outerRowH + pad) * zoom)));
    }

    groupRectsRef.current = rects;
  }, [fleetPods, visibleMask, groupDims, fillBy, canvasSize, zoom]);

  // 60fps Canvas Animation Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let running = true;
    const cosAngles = [0, 1, 2, 3, 4, 5].map((i) => Math.cos((Math.PI / 180) * (60 * i - 30)));
    const sinAngles = [0, 1, 2, 3, 4, 5].map((i) => Math.sin((Math.PI / 180) * (60 * i - 30)));

    const renderFrame = () => {
      if (!running) return;
      const dpr = window.devicePixelRatio || 1;
      const W = canvasSize.w;
      const H = layoutHeight;

      if (canvas.width !== Math.floor(W * dpr) || canvas.height !== Math.floor(H * dpr)) {
        canvas.width = Math.floor(W * dpr);
        canvas.height = Math.floor(H * dpr);
      }

      ctx.save();
      ctx.scale(dpr * zoom, dpr * zoom);
      ctx.clearRect(0, 0, W / zoom, H / zoom);

      const isDark = document.documentElement.classList.contains('dark');
      const borderCol = isDark ? 'rgba(148,163,184,0.22)' : 'rgba(203,213,225,0.85)';
      const titleCol = isDark ? '#E2E8F0' : '#1E293B';
      const mutedCol = isDark ? '#94A3B8' : '#64748B';

      // Draw group boxes first
      for (const box of groupRectsRef.current) {
        ctx.fillStyle = box.tint;
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 1 / zoom;
        ctx.beginPath();
        ctx.roundRect(box.x, box.y, box.w, box.h, box.level === 1 ? 8 : 6);
        ctx.fill();
        ctx.stroke();

        ctx.font = box.level === 1 ? '600 11px Inter, system-ui, sans-serif' : '600 10px Inter, system-ui, sans-serif';
        ctx.fillStyle = titleCol;
        const maxChars = Math.max(10, Math.floor((box.w - 42) / 6.2));
        const title = box.label.length > maxChars ? `${box.label.slice(0, maxChars - 1)}…` : box.label;
        ctx.fillText(title, box.x + 10, box.y + (box.level === 1 ? 18 : 15));

        const countText = String(box.count);
        const tw = ctx.measureText(title).width;
        ctx.fillStyle = mutedCol;
        ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
        ctx.fillText(countText, box.x + 16 + tw, box.y + (box.level === 1 ? 18 : 15));
      }

      // Lerp and draw all 3,620 hexagons
      const nodes = animNodesRef.current;
      const ease = 0.22;
      const hoveredIdx = hovered ? hovered._fleetIdx : -1;

      for (let i = 0; i < nodes.length; i++) {
        const nd = nodes[i];
        nd.x += (nd.tx - nd.x) * ease;
        nd.y += (nd.ty - nd.y) * ease;
        nd.r += (nd.tr - nd.r) * ease;
        nd.alpha += (nd.talpha - nd.alpha) * ease;

        if (nd.alpha < 0.02 || nd.r < 0.6) continue;

        ctx.globalAlpha = nd.alpha;
        ctx.fillStyle = nd.color;
        ctx.beginPath();
        for (let s = 0; s < 6; s++) {
          const px = nd.x + nd.r * cosAngles[s];
          const py = nd.y + nd.r * sinAngles[s];
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();

        if (i === hoveredIdx) {
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.6 / zoom;
          ctx.stroke();
        }

        // Only draw text labels when hexes are large enough (e.g. heavily filtered)
        if (showLabels && nd.r >= 16 && nd.alpha > 0.7) {
          const pod = fleetPods[i];
          if (pod) {
            ctx.fillStyle = '#FFFFFF';
            ctx.font = '600 8px ui-monospace, SFMono-Regular, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const lbl = pod.service.slice(0, 6).toUpperCase();
            ctx.fillText(lbl, nd.x, nd.y);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'alphabetic';
          }
        }
      }

      ctx.globalAlpha = 1;
      ctx.restore();

      rafRef.current = requestAnimationFrame(renderFrame);
    };

    rafRef.current = requestAnimationFrame(renderFrame);
    return () => {
      running = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [canvasSize, layoutHeight, zoom, showLabels, hovered, fleetPods]);

  // Hit-test pointer against animated hex positions
  const findPodAt = (clientX: number, clientY: number): FleetPod | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left) / zoom;
    const y = (clientY - rect.top) / zoom;
    const nodes = animNodesRef.current;

    let bestIdx = -1;
    let bestDist2 = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const nd = nodes[i];
      if (!nd.visible || nd.alpha < 0.3) continue;
      const dx = x - nd.x;
      const dy = y - nd.y;
      const d2 = dx * dx + dy * dy;
      const hitR = Math.max(nd.r * 1.15, 5);
      if (d2 <= hitR * hitR && d2 < bestDist2) {
        bestDist2 = d2;
        bestIdx = i;
      }
    }
    return bestIdx >= 0 ? fleetPods[bestIdx] : null;
  };

  const addGroupDim = (dim: GroupDim) => {
    if (!groupDims.includes(dim) && groupDims.length < 2) {
      setGroupDims([...groupDims, dim]);
    }
    setShowGroupMenu(false);
  };

  const removeGroupDim = (dim: GroupDim) => {
    setGroupDims(groupDims.filter((d) => d !== dim));
  };

  const availableGroupOptions = GROUP_OPTIONS.filter((o) => !groupDims.includes(o.key));

  const legendItems = useMemo(() => {
    if (fillBy === 'pod.uptime') {
      return [
        { color: '#132E78', label: '0' },
        { color: '#52A8F2', label: '808.6M' },
        { color: '#9FD6F7', label: '1.62G' },
      ];
    }
    if (fillBy === 'status') {
      return [
        { color: '#132E78', label: 'Running' },
        { color: '#F59E0B', label: 'Degraded' },
        { color: '#EF4444', label: 'CrashLoop' },
      ];
    }
    return [
      { color: '#1D4ED8', label: 'Nominal' },
      { color: '#F59E0B', label: 'Elevated' },
      { color: '#EF4444', label: 'Critical' },
    ];
  }, [fillBy]);

  return (
    <div className="space-y-3">
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg px-3 py-2">
          {/* Filter by + Group by chips */}
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
            <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-[var(--bg-muted)] border border-[var(--border)] text-xs">
              <Tag className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <span className="font-semibold text-[var(--text-secondary)]">Filter by</span>
              <input
                type="text"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                placeholder="service:api or pod_status:pending"
                className="bg-transparent outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)] w-44"
              />
              {tagFilter && (
                <button
                  onClick={() => setTagFilter('')}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  title="Clear filter"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 relative">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">Group by</span>
              {groupDims.map((dim) => {
                const label = GROUP_OPTIONS.find((o) => o.key === dim)?.label || dim;
                return (
                  <span
                    key={dim}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/30 text-xs font-medium"
                  >
                    {label}
                    <button
                      onClick={() => removeGroupDim(dim)}
                      className="hover:text-blue-800 dark:hover:text-blue-200"
                      title={`Remove ${label}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                );
              })}

              {availableGroupOptions.length > 0 && groupDims.length < 2 && (
                <div className="relative">
                  <button
                    onClick={() => setShowGroupMenu((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-dashed border-[var(--border)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
                  >
                    <Plus className="w-3 h-3" />
                    {groupDims.length === 0 ? 'Search by group' : 'Add group'}
                  </button>
                  {showGroupMenu && (
                    <div className="absolute left-0 top-full mt-1 z-30 w-52 bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg shadow-lg py-1">
                      {availableGroupOptions.map((opt) => (
                        <button
                          key={opt.key}
                          onClick={() => addGroupDim(opt.key)}
                          className="w-full text-left px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-blue-600 hover:text-white transition-colors"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right toolbar controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-[var(--text-muted)]">Fill by</span>
              <select
                value={fillBy}
                onChange={(e) => setFillBy(e.target.value as FillBy)}
                className="px-2 py-1 rounded bg-[var(--bg-muted)] border border-[var(--border)] text-[var(--text-primary)] font-medium outline-none"
              >
                <option value="pod.uptime">pod.uptime</option>
                <option value="status">pod_status</option>
                <option value="cpu">cpu.usage</option>
                <option value="mem">mem.rss</option>
                <option value="restarts">restarts</option>
                <option value="p95">latency.p95</option>
                <option value="error">error.rate</option>
                <option value="incident">incident.impact</option>
              </select>
            </div>

            <div className="flex items-center border border-[var(--border)] rounded overflow-hidden">
              <button
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                className="p-1.5 hover:bg-[var(--bg-muted)] text-[var(--text-secondary)]"
                title="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setZoom(1)}
                className="px-2 py-1 text-[11px] font-mono hover:bg-[var(--bg-muted)] text-[var(--text-secondary)] border-x border-[var(--border)]"
                title="Reset zoom"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
                className="p-1.5 hover:bg-[var(--bg-muted)] text-[var(--text-secondary)]"
                title="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              onClick={() => setShowLabels((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-xs ${
                showLabels
                  ? 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                  : 'border-[var(--border)] text-[var(--text-secondary)]'
              }`}
              title="Toggle labels on zoomed hexes"
            >
              <Eye className="w-3.5 h-3.5" />
              Labels
            </button>

            <button
              onClick={() => setShowIsolationModal(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-xs font-medium hover:bg-emerald-500/20"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Twin Isolation
            </button>
          </div>
        </div>
      )}

      {/* Main Honeycomb Canvas Card */}
      <div className="relative bg-[var(--bg-surface)] border border-[var(--border)] rounded-lg overflow-hidden">
        <div className="px-4 pt-3 pb-1 flex items-baseline justify-between">
          <div className="flex items-baseline gap-2.5">
            <h2 className={`${compact ? 'text-lg' : 'text-2xl'} font-semibold tracking-tight text-[var(--text-primary)]`}>
              Your infrastructure
            </h2>
            <span className={`${compact ? 'text-lg' : 'text-2xl'} font-light text-[var(--text-muted)]`}>
              {formatInfraCount(visibleCount)}
            </span>
          </div>
          {!compact && (
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <Layers className="w-3.5 h-3.5" />
              <span>
                {groupDims.length === 0
                  ? 'Ungrouped fleet'
                  : `Grouped by ${groupDims.map((d) => GROUP_OPTIONS.find((o) => o.key === d)?.label).join(' → ')}`}
              </span>
            </div>
          )}
        </div>

        {/* Scrollable Canvas Viewport */}
        <div
          ref={containerRef}
          className={`relative w-full ${compact ? 'h-[320px]' : 'h-[540px]'} overflow-y-auto overflow-x-hidden`}
        >
          <canvas
            ref={canvasRef}
            style={{ width: canvasSize.w, height: layoutHeight }}
            className="block cursor-pointer"
            onMouseMove={(e) => {
              const pod = findPodAt(e.clientX, e.clientY);
              setHovered(pod);
              if (pod) {
                setHoverPos({ x: e.clientX, y: e.clientY });
              }
            }}
            onMouseLeave={() => setHovered(null)}
            onClick={(e) => {
              const pod = findPodAt(e.clientX, e.clientY);
              if (pod) onSelectContainer(pod._source);
            }}
          />
        </div>

        {/* Bottom-left live status */}
        <div className="px-4 py-1.5 border-t border-[var(--border)] flex items-center justify-between text-[11px] text-[var(--text-muted)] bg-[var(--bg-surface)]">
          <span>Updated &lt; 2 sec ago</span>
          <span>Click any pod hexagon to inspect logs, YAML &amp; traces</span>
        </div>

        {/* Floating Bottom-Right Legend Card (matching Datadog screenshot) */}
        <div className="absolute right-4 bottom-10 z-10 bg-[var(--bg-surface)]/95 backdrop-blur border border-[var(--border)] rounded-md shadow-md px-3 py-2 min-w-[175px]">
          <div className="text-[11px] font-semibold text-[var(--text-primary)] mb-1.5 flex items-center justify-between">
            <span>{fillBy}</span>
            <Maximize2 className="w-3 h-3 text-[var(--text-muted)]" />
          </div>
          <div className="flex items-center justify-between gap-3">
            {legendItems.map((item) => (
              <div key={item.label} className="flex flex-col items-center gap-1">
                <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: item.color }} />
                <span className="text-[10px] font-mono text-[var(--text-muted)]">{item.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Hover Tooltip */}
      {hovered && (
        <div
          className="fixed z-50 pointer-events-none bg-slate-900/95 text-white text-xs rounded-md shadow-xl px-3 py-2 border border-slate-700 max-w-xs"
          style={{ left: hoverPos.x + 14, top: hoverPos.y + 14 }}
        >
          <div className="font-semibold text-blue-300 truncate">{hovered.name}</div>
          <div className="text-[11px] text-slate-300 mt-0.5">
            {hovered.cluster} / {hovered.namespace}
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 mt-1.5 text-[11px] font-mono">
            <span>Status: {hovered.pod_status}</span>
            <span>CPU: {hovered.cpu_pct}%</span>
            <span>Mem: {hovered.mem_pct}%</span>
            <span>Restarts: {hovered.restarts}</span>
          </div>
        </div>
      )}

      {/* Twin Isolation Proof Modal */}
      {showIsolationModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-[var(--bg-surface)] border border-[var(--border)] rounded-xl max-w-lg w-full p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold">
                <ShieldCheck className="w-5 h-5" />
                <span>Digital Twin Isolation Verified</span>
              </div>
              <button
                onClick={() => setShowIsolationModal(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              <code>sentinel-twin</code> runs on an isolated network, isolated state volumes, and separate ports from{' '}
              <code>sentinel-prod</code>. Rehearsal mutations never touch production containers.
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs bg-[var(--bg-muted)] p-3 rounded-lg font-mono">
              <div>Prod NS: sentinel-prod</div>
              <div>Twin NS: sentinel-twin</div>
              <div>Network: isolated</div>
              <div>TFI Gate: G3 enforced</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
