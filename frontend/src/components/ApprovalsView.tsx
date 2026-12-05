import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, OctagonAlert, Clock } from 'lucide-react';
import { SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  onApproveAction: (incId: string, action: 'approve' | 'deny' | 'stop', pin: string) => Promise<void>;
}

export const ApprovalsView: React.FC<Props> = ({ snapshot, onApproveAction }) => {
  const [pin, setPin] = useState('2026');
  const [statusMsg, setStatusMsg] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const pending = snapshot.incidents.filter((i) => i.state === 'AWAITING_APPROVAL');
  const recent = snapshot.incidents.filter((i) => i.state !== 'AWAITING_APPROVAL').slice(0, 8);

  const act = async (incId: string, action: 'approve' | 'deny' | 'stop') => {
    try {
      await onApproveAction(incId, action, pin);
      setStatusMsg(`Command '${action}' accepted for ${incId}`);
    } catch (e: any) {
      setStatusMsg(e?.message || 'Action rejected');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-5 space-y-4">
        <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-txt">PIN-Bound Approval Queue (CH8 · 120s TTL)</h2>
            <span className="text-xs font-mono px-2 py-0.5 rounded bg-violetAccent/20 text-violetAccent">{pending.length} pending</span>
          </div>

          <div className="p-3 rounded-lg bg-panelAlt border border-borderCol space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted">Operator PIN (bound to exact plan_hash)</span>
              <input
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="w-28 px-2.5 py-1 rounded bg-panel border border-borderCol font-mono text-sm text-center text-txt"
              />
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'CLR', '2026'].map((k) => (
                <button
                  key={k}
                  onClick={() => {
                    if (k === 'CLR') setPin('');
                    else if (k === '2026') setPin('2026');
                    else setPin((p) => (p.length < 6 ? p + k : p));
                  }}
                  className="py-2 rounded bg-panel border border-borderCol text-xs font-mono text-txt hover:border-violetAccent"
                >
                  {k}
                </button>
              ))}
            </div>
          </div>

          {statusMsg && <div className="p-2 rounded bg-cyanGlow/15 text-xs font-mono text-cyanGlow">{statusMsg}</div>}
        </div>

        <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-2">
          <div className="text-xs font-semibold text-muted uppercase">Recent Decisions</div>
          {recent.length === 0 && <div className="text-xs text-muted">No recent approval decisions yet.</div>}
          {recent.map((inc) => (
            <div key={inc.incident_id} className="p-2.5 rounded bg-panelAlt/60 flex items-center justify-between text-xs font-mono">
              <span className="text-txt">{inc.incident_id} · {inc.selected_plan?.action || 'escalate'}</span>
              <span className={inc.state === 'RESOLVED' ? 'text-healthy' : 'text-degraded'}>
                {inc.approval_status === 'expired' ? 'expired' : inc.state} ({inc.approval_actor || (inc.autonomous ? 'auto' : '—')})
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="lg:col-span-7 space-y-3">
        {pending.length === 0 ? (
          <div className="p-8 rounded-xl bg-panel border border-borderCol text-center space-y-2">
            <div className="text-sm font-semibold text-txt">Approval Queue Clear</div>
            <div className="text-xs text-muted">
              No incidents are awaiting human PIN approval right now. Trigger a fault on the Judge Console (`F5`, `F2`, or `F7`) to see a live gated approval request with twin counterfactual proof.
            </div>
          </div>
        ) : (
          pending.map((inc) => {
            const remS = inc.approval_expires_at
              ? Math.max(0, Math.round((new Date(inc.approval_expires_at).getTime() - nowMs) / 1000))
              : 120;
            return (
              <div key={inc.incident_id} className="p-4 rounded-xl bg-panel border border-cyanGlow/50 space-y-3">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="font-bold text-txt">{inc.incident_id} · {inc.priority} · {inc.root_service}</span>
                  <span className={`flex items-center gap-1 font-semibold ${remS < 25 ? 'text-critical' : 'text-degraded'}`}>
                    <Clock className="w-3.5 h-3.5" /> {remS}s remaining
                  </span>
                </div>
                <div className="text-xs text-txt">{inc.diagnosis?.what_happened}</div>
                <div className="p-2.5 rounded bg-panelAlt font-mono text-[11px] space-y-1 text-txt">
                  <div>Plan: <strong className="text-cyanGlow">{inc.selected_plan?.action}</strong> ({inc.selected_plan?.service}) · Risk: <strong>{inc.risk}</strong></div>
                  <div>Twin TFI: <strong>{inc.rehearsal?.tfi.tfi.toFixed(3)}</strong> · CFT Effect: <strong>+{inc.rehearsal?.cft.effect.toFixed(3)}</strong></div>
                  <div className="text-muted">Plan Hash: {inc.plan_hash}</div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button onClick={() => act(inc.incident_id, 'approve')} className="py-2.5 rounded-lg bg-healthy text-white text-xs font-bold flex items-center justify-center gap-1 hover:opacity-90">
                    <CheckCircle2 className="w-4 h-4" /> Approve
                  </button>
                  <button onClick={() => act(inc.incident_id, 'deny')} className="py-2.5 rounded-lg bg-panelAlt border border-borderCol text-txt text-xs font-semibold flex items-center justify-center gap-1 hover:border-degraded">
                    <XCircle className="w-4 h-4" /> Deny
                  </button>
                  <button onClick={() => act(inc.incident_id, 'stop')} className="py-2.5 rounded-lg bg-critical text-white text-xs font-bold flex items-center justify-center gap-1 hover:opacity-90">
                    <OctagonAlert className="w-4 h-4" /> STOP
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
