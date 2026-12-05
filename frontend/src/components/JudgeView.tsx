import React, { useState } from 'react';
import { Flame, RotateCcw, Zap, RefreshCw } from 'lucide-react';
import { SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  onInject: (faultId: string) => Promise<void>;
  onClear: () => Promise<void>;
  onResetDemo: () => Promise<void>;
  onOpenIncidents: () => void;
}

const FAULTS = [
  { id: 'F5', title: 'Poison Job', svc: 'worker', risk: 'low (auto after n=5)', desc: 'Inserts crashing job row; worker crash-loops & queue rises.' },
  { id: 'F2', title: 'Bad Deploy (v2)', svc: 'api', risk: 'medium (human)', desc: 'Deploys api:v2; triggers HTTP 500s on order creation.' },
  { id: 'F7', title: 'DB Down', svc: 'db', risk: 'low (no control, human)', desc: 'Stops database container; cascades to api & worker.' },
  { id: 'F1', title: 'Memory Leak', svc: 'api', risk: 'medium (human)', desc: 'Enables cache_unbounded=true; memory slope & OOM.' },
  { id: 'F6', title: 'Traffic Spike x5', svc: 'gateway/api', risk: 'low (blast ~1.0, human)', desc: 'Multiplies inbound RPS 5x; saturates single replica.' },
  { id: 'F3', title: 'Pool Starved', svc: 'api', risk: 'medium (human)', desc: 'Sets DB_POOL=1; spikes p95 latency and pool timeouts.' },
  { id: 'F4', title: 'Slow Query', svc: 'db', risk: 'medium (human)', desc: 'Drops orders.user_id index; triggers full table scans.' },
];

export const JudgeView: React.FC<Props> = ({ snapshot, onInject, onClear, onResetDemo, onOpenIncidents }) => {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const trigger = async (fid: string) => {
    setBusy(true);
    try {
      await onInject(fid);
      setMsg(`Injected ${fid}. Sentinel closed-loop triggered!`);
    } finally {
      setBusy(false);
    }
  };

  const resetAll = async () => {
    setBusy(true);
    try {
      await onClear();
      setMsg('All faults cleared back to calm baseline.');
    } finally {
      setBusy(false);
    }
  };

  const resetDemo = async () => {
    setBusy(true);
    try {
      await onResetDemo();
      setMsg('Reset demo cleanly with 4 seeded F5 runs (ready for Run 1 ask -> Run 2 auto!).');
    } finally {
      setBusy(false);
    }
  };

  const latest = snapshot.active_incident;

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="p-5 rounded-xl bg-panel border border-borderCol flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-txt flex items-center gap-2">
            <Flame className="w-5 h-5 text-critical" /> Live Fault Injection Console (/judge)
          </h2>
          <p className="text-xs text-muted mt-1">
            Trigger real faults on <span className="font-mono text-txt">sentinel-prod</span>. Press <strong>Poison Job (F5)</strong> twice to watch Run 1 ask human (PIN: 2026) and Run 2 heal autonomously!
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy}
            onClick={resetAll}
            className="px-3.5 py-2 rounded-lg bg-panelAlt border border-borderCol text-xs font-medium text-txt hover:border-cyanGlow flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Clear Faults
          </button>
          <button
            disabled={busy}
            onClick={resetDemo}
            className="px-3.5 py-2 rounded-lg bg-violetAccent text-white text-xs font-medium hover:opacity-90 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reset Demo (4 Seeds)
          </button>
        </div>
      </div>

      {msg && <div className="p-3 rounded-lg bg-cyanGlow/15 border border-cyanGlow/40 text-xs font-mono text-cyanGlow">{msg}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {FAULTS.map((f) => (
          <button
            key={f.id}
            disabled={busy}
            onClick={() => trigger(f.id)}
            className="text-left p-4 rounded-xl bg-panel border border-borderCol hover:border-violetAccent transition-all group"
          >
            <div className="flex items-center justify-between font-mono text-xs">
              <span className="px-2 py-0.5 rounded bg-critical/15 text-critical font-bold">{f.id}</span>
              <span className="text-muted">{f.svc}</span>
            </div>
            <div className="text-sm font-semibold text-txt mt-2 group-hover:text-cyanGlow">{f.title}</div>
            <div className="text-xs text-muted mt-1">{f.desc}</div>
            <div className="text-[11px] font-mono text-violetAccent mt-2">Risk: {f.risk}</div>
          </button>
        ))}
      </div>

      {latest && (
        <div
          onClick={onOpenIncidents}
          className="p-4 rounded-xl bg-panel border border-violetAccent/50 cursor-pointer hover:border-violetAccent flex flex-wrap items-center justify-between gap-3"
        >
          <div>
            <div className="text-xs font-mono text-cyanGlow flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5" /> Live Status: {latest.incident_id} · {latest.state}
            </div>
            <div className="text-xs text-txt mt-1">{latest.diagnosis?.what_happened || latest.grouping_reason}</div>
          </div>
          <span className="text-xs font-mono text-violetAccent underline">Open Incident Detail -&gt;</span>
        </div>
      )}
    </div>
  );
};
