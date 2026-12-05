import React, { useState } from 'react';
import { GitBranch, ArrowRight } from 'lucide-react';
import { SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
}

const NODE_POS: Record<string, { x: number; y: number }> = {
  gateway: { x: 110, y: 140 },
  api: { x: 320, y: 140 },
  db: { x: 540, y: 140 },
  worker: { x: 320, y: 270 },
};

export const DependenciesView: React.FC<Props> = ({ snapshot }) => {
  const [selectedAction, setSelectedAction] = useState<'api' | 'worker' | 'db'>('worker');
  const [highlightJourney, setHighlightJourney] = useState(true);

  const blast =
    selectedAction === 'api'
      ? snapshot.depmap.blast_api
      : selectedAction === 'db'
      ? snapshot.depmap.blast_db
      : snapshot.depmap.blast_worker;

  const prodContainers = snapshot.containers.filter((c) => c.namespace === 'sentinel-prod');
  const healthOf = (svc: string) => prodContainers.find((c) => c.service === svc)?.health || 'healthy';
  const rpsOf = (svc: string) => prodContainers.filter((c) => c.service === svc).reduce((acc, c) => acc + c.rps, 0);
  const errOf = (svc: string) => prodContainers.find((c) => c.service === svc)?.error_rate || 0;

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-panel border border-borderCol flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-txt flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-violetAccent" /> Service Dependency Map &amp; Blast-Radius Overlay (CH11 / D9)
          </h2>
          <p className="text-xs text-muted mt-0.5">
            Inspect live consumer RPS, error rates, impacted synthetic journey, and why API actions require human approval.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs font-mono">
          <button
            onClick={() => setHighlightJourney((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border ${highlightJourney ? 'bg-cyanGlow/15 border-cyanGlow text-cyanGlow' : 'bg-panelAlt border-borderCol text-muted'}`}
          >
            {highlightJourney ? 'Journey Highlight ON' : 'Journey Highlight OFF'}
          </button>
          {([
            ['worker', 'Worker: quarantine_job'],
            ['api', 'API: rollback_image'],
            ['db', 'DB: start_service'],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setSelectedAction(k)}
              className={`px-3 py-1.5 rounded-lg border ${
                selectedAction === k ? 'bg-violetAccent text-white border-violetAccent' : 'bg-panelAlt border-borderCol text-muted hover:text-txt'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 p-4 rounded-xl bg-panel border border-borderCol">
          <svg viewBox="0 0 680 340" className="w-full h-80">
            <defs>
              <marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                <path d="M0,0 L0,6 L7,3 z" fill="var(--violet)" />
              </marker>
            </defs>

            {snapshot.depmap.edges.map((e, i) => {
              const p1 = NODE_POS[e.from];
              const p2 = NODE_POS[e.to];
              if (!p1 || !p2) return null;
              const edgeKey = `${e.from}->${e.to}`;
              const rps = blast?.inbound_rps_per_consumer?.[edgeKey] ?? 18.0;
              const isJourney = highlightJourney && ((e.from === 'gateway' && e.to === 'api') || (e.from === 'api' && e.to === 'db'));
              return (
                <g key={i}>
                  <line
                    x1={p1.x}
                    y1={p1.y}
                    x2={p2.x}
                    y2={p2.y}
                    stroke={isJourney ? 'var(--cyan)' : 'var(--violet)'}
                    strokeWidth={isJourney ? 3.5 : 2}
                    strokeDasharray={isJourney ? undefined : '5 4'}
                    markerEnd="url(#arrow)"
                  />
                  <rect x={(p1.x + p2.x) / 2 - 38} y={(p1.y + p2.y) / 2 - 12} width={76} height={22} rx={6} fill="var(--panel)" stroke="var(--border)" />
                  <text x={(p1.x + p2.x) / 2} y={(p1.y + p2.y) / 2 + 3} textAnchor="middle" fill="var(--text)" fontSize={10} fontFamily="JetBrains Mono, monospace">
                    {rps.toFixed(1)} rps
                  </text>
                </g>
              );
            })}

            {Object.entries(NODE_POS).map(([svc, pos]) => {
              const h = healthOf(svc);
              const isAffected = blast?.affected_services?.includes(svc);
              const strokeCol = h === 'healthy' ? 'var(--healthy)' : h === 'degraded' ? 'var(--degraded)' : 'var(--critical)';
              return (
                <g key={svc}>
                  {isAffected && (
                    <circle cx={pos.x} cy={pos.y} r={43} fill="none" stroke="var(--critical)" strokeWidth={2} strokeDasharray="5 4" />
                  )}
                  <circle cx={pos.x} cy={pos.y} r={35} fill="var(--panelAlt)" stroke={strokeCol} strokeWidth={3} />
                  <text x={pos.x} y={pos.y - 2} textAnchor="middle" fill="var(--text)" fontSize={12} fontWeight={700} fontFamily="JetBrains Mono, monospace">
                    {svc.toUpperCase()}
                  </text>
                  <text x={pos.x} y={pos.y + 13} textAnchor="middle" fill="var(--muted)" fontSize={9.5} fontFamily="JetBrains Mono, monospace">
                    {rpsOf(svc).toFixed(0)} rps · {(errOf(svc) * 100).toFixed(1)}%
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="lg:col-span-4 p-4 rounded-xl bg-panel border border-borderCol space-y-3 text-xs font-mono">
          <div className="text-xs font-semibold uppercase tracking-wider text-txt font-sans">Blast Radius Inputs (D9)</div>
          <div className="p-3 rounded-lg bg-panelAlt border border-borderCol">
            <div className="text-muted text-[11px]">Computed Blast Radius</div>
            <div className={`text-2xl font-bold mt-1 ${(blast?.blast_radius || 0) > 0.3 ? 'text-critical' : 'text-healthy'}`}>
              {((blast?.blast_radius || 0) * 100).toFixed(1)}%
            </div>
            <div className="text-[11px] text-muted mt-1 font-sans">{blast?.reason}</div>
          </div>
          <div className="space-y-1.5">
            <div className="text-muted">Affected Services: <span className="text-txt">{(blast?.affected_services || []).join(', ')}</span></div>
            <div className="text-muted">Impacted Journey: <span className="text-cyanGlow">{selectedAction === 'worker' ? 'async queue only' : 'login -> order -> read'}</span></div>
            <div className="text-muted">Total RPS: <span className="text-txt">{blast?.total_rps}</span> · Affected RPS: <span className="text-txt">{blast?.affected_rps}</span></div>
          </div>
          <div className="pt-2 border-t border-borderCol space-y-1">
            <div className="text-[11px] font-sans font-semibold text-txt">Inbound RPS per Consumer</div>
            {Object.entries(blast?.inbound_rps_per_consumer || {}).map(([edge, val]) => (
              <div key={edge} className="flex justify-between text-[11px]">
                <span className="text-muted flex items-center gap-1">{edge} <ArrowRight className="w-3 h-3" /></span>
                <span className="text-txt">{Number(val).toFixed(1)} rps</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
