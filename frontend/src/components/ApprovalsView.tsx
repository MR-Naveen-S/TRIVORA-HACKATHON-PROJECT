import React, { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, OctagonAlert, Clock, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  onApproveAction: (incId: string, action: 'approve' | 'deny' | 'stop', pin: string) => Promise<void>;
}

export const ApprovalsView: React.FC<Props> = ({ snapshot, onApproveAction }) => {
  const [pin, setPin] = useState('2026');
  const [showPin, setShowPin] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const pending = snapshot.incidents.filter((i) => i.state === 'AWAITING_APPROVAL');
  const recent = snapshot.incidents.filter((i) => i.state !== 'AWAITING_APPROVAL').slice(0, 10);
  const pinValid = /^\d{4,6}$/.test(pin);

  const act = async (incId: string, action: 'approve' | 'deny' | 'stop') => {
    if (!pinValid) {
      setStatusMsg({ type: 'err', text: 'Enter a valid 4 to 6 digit operator PIN before submitting.' });
      return;
    }
    setSubmittingId(incId);
    try {
      await onApproveAction(incId, action, pin);
      setStatusMsg({ type: 'ok', text: `Command '${action.toUpperCase()}' verified with PIN and applied to ${incId}.` });
    } catch (e: any) {
      setStatusMsg({ type: 'err', text: e?.message || 'Action rejected by PIN verifier.' });
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* Left: Real-Time PIN Pad & Recent Audit Decisions */}
      <div className="lg:col-span-5 flex flex-col gap-4">
        <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3 transition-colors">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-txt flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-violetAccent" />
              PIN-Bound Approval Gate (120s TTL)
            </h2>
            <span className={`text-xs font-mono px-2 py-0.5 rounded border ${pending.length > 0 ? 'bg-degraded/15 text-degraded border-degraded/40' : 'bg-healthy/15 text-healthy border-healthy/40'}`}>
              {pending.length} pending
            </span>
          </div>

          <div className="p-3.5 rounded-lg bg-panelAlt border border-borderCol space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-txt">Real-Time Operator PIN</div>
                <div className="text-[11px] text-muted">Cryptographically bound to plan_hash</div>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={6}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="PIN"
                  className="w-24 px-2.5 py-1.5 rounded bg-panel border border-borderCol font-mono text-sm text-center text-txt focus:outline-none focus:border-violetAccent"
                />
                <button
                  onClick={() => setShowPin((v) => !v)}
                  className="p-1.5 rounded bg-panel border border-borderCol text-muted hover:text-txt"
                  title={showPin ? 'Hide PIN' : 'Show PIN'}
                >
                  {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className={pinValid ? 'text-healthy flex items-center gap-1' : 'text-critical'}>
                <ShieldCheck className="w-3.5 h-3.5" />
                {pinValid ? `PIN ready (${pin.length} digits)` : 'Enter 4-6 digit numeric PIN'}
              </span>
              <span className="text-muted">Default demo PIN: 2026</span>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'CLR', '2026'].map((k) => (
                <button
                  key={k}
                  onClick={() => {
                    if (k === 'CLR') setPin('');
                    else if (k === '2026') setPin('2026');
                    else setPin((p) => (p.length < 6 ? p + k : p));
                  }}
                  className="py-2 rounded bg-panel border border-borderCol text-xs font-mono text-txt hover:border-violetAccent active:scale-95 transition-all"
                >
                  {k}
                </button>
              ))}
            </div>
          </div>

          {statusMsg && (
            <div className={`p-2.5 rounded-lg border text-xs font-mono ${statusMsg.type === 'ok' ? 'bg-healthy/10 border-healthy/40 text-healthy' : 'bg-critical/10 border-critical/40 text-critical'}`}>
              {statusMsg.text}
            </div>
          )}
        </div>

        <div className="flex-1 p-4 rounded-xl bg-panel border border-borderCol space-y-2.5 flex flex-col min-h-[260px]">
          <div className="text-xs font-semibold text-muted uppercase tracking-wider">Recent Approval Decisions</div>
          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 max-h-[360px]">
            {recent.length === 0 && <div className="text-xs text-muted">No recent approval decisions yet.</div>}
            {recent.map((inc) => (
              <div key={inc.incident_id} className="p-2.5 rounded-lg bg-panelAlt/60 border border-borderCol/60 flex items-center justify-between text-xs font-mono">
                <span className="text-txt font-medium">{inc.incident_id} · {inc.selected_plan?.action || 'escalate'}</span>
                <span className={inc.state === 'RESOLVED' ? 'text-healthy' : 'text-degraded'}>
                  {inc.approval_status === 'expired' ? 'expired' : inc.state} ({inc.approval_actor || (inc.autonomous ? 'auto' : '-')})
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right: Pending Human-Gated Approvals */}
      <div className="lg:col-span-7 flex flex-col gap-3">
        {pending.length === 0 ? (
          <div className="flex-1 p-8 rounded-xl bg-panel border border-borderCol flex flex-col items-center justify-center text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-healthy" />
            <div className="text-sm font-semibold text-txt">Approval Queue Clear</div>
            <div className="text-xs text-muted max-w-md">
              No incidents are awaiting human PIN approval right now. Trigger a fault from Overview (F5 or F2) to generate a live gated approval request with twin counterfactual proof.
            </div>
          </div>
        ) : (
          pending.map((inc) => {
            const remS = inc.approval_expires_at
              ? Math.max(0, Math.round((new Date(inc.approval_expires_at).getTime() - nowMs) / 1000))
              : 120;
            const pct = Math.max(0, Math.min(100, Math.round((remS / 120) * 100)));
            const busy = submittingId === inc.incident_id;
            return (
              <div key={inc.incident_id} className="p-4 rounded-xl bg-panel border border-violetAccent/50 space-y-3 shadow-sm transition-all">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="font-bold text-txt">{inc.incident_id} · {inc.priority} · {inc.root_service}</span>
                  <span className={`flex items-center gap-1 font-semibold ${remS < 25 ? 'text-critical' : 'text-degraded'}`}>
                    <Clock className="w-3.5 h-3.5" /> {remS}s remaining
                  </span>
                </div>

                <div className="h-1.5 w-full rounded bg-panelAlt overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ${remS < 25 ? 'bg-critical' : 'bg-violetAccent'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="text-xs text-txt">{inc.diagnosis?.what_happened}</div>
                <div className="p-3 rounded-lg bg-panelAlt font-mono text-[11px] space-y-1 text-txt border border-borderCol">
                  <div>Plan: <strong className="text-violetAccent">{inc.selected_plan?.action}</strong> ({inc.selected_plan?.service}) · Risk: <strong>{inc.risk}</strong></div>
                  <div>Twin TFI: <strong>{inc.rehearsal?.tfi.tfi.toFixed(3)}</strong> · CFT Effect: <strong>+{inc.rehearsal?.cft.effect.toFixed(3)}</strong></div>
                  <div className="text-muted">Plan Hash: {inc.plan_hash}</div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    disabled={busy || !pinValid}
                    onClick={() => act(inc.incident_id, 'approve')}
                    className="py-2.5 rounded-lg bg-healthy text-white text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    <CheckCircle2 className="w-4 h-4" /> {busy ? 'Executing...' : 'Approve & Execute'}
                  </button>
                  <button
                    disabled={busy || !pinValid}
                    onClick={() => act(inc.incident_id, 'deny')}
                    className="py-2.5 rounded-lg bg-panelAlt border border-borderCol text-txt text-xs font-bold flex items-center justify-center gap-1.5 hover:border-critical disabled:opacity-50 transition-colors"
                  >
                    <XCircle className="w-4 h-4 text-critical" /> Deny &amp; Escalate
                  </button>
                  <button
                    disabled={busy || !pinValid}
                    onClick={() => act(inc.incident_id, 'stop')}
                    className="py-2.5 rounded-lg bg-critical text-white text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    <OctagonAlert className="w-4 h-4" /> Emergency Stop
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
