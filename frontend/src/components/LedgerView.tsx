import React, { useState } from 'react';
import { Lock, CheckCircle2, AlertTriangle, Download, Unlock } from 'lucide-react';
import { SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  onVerifyLedger: () => Promise<{ valid: boolean; message: string }>;
  onUnfreezeChain: (chain: string, pin: string) => Promise<void>;
}

export const LedgerView: React.FC<Props> = ({ snapshot, onVerifyLedger, onUnfreezeChain }) => {
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<any | null>(snapshot.ledger.entries[0] || null);
  const [pin, setPin] = useState('2026');
  const f5 = snapshot.trust?.f5_summary;

  const runVerify = async () => {
    const res = await onVerifyLedger();
    setVerifyMsg(`${res.valid ? 'VERIFIED' : 'TAMPER DETECTED'}: ${res.message}`);
  };

  const downloadLedger = () => {
    const entries = snapshot.ledger.entries || [];
    const envelope = {
      schema: 'healy.ledger.export.v1',
      validated: Boolean(snapshot.ledger.valid),
      exported_at: new Date().toISOString(),
      count: entries.length,
      data: entries,
    };
    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'healy-proof-ledger.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Learn Phase: Trust Posterior & Evidence Rows */}
      <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-txt">Learn Phase: Signature-Scoped Trust Posterior (CH3)</h2>
            <p className="text-xs text-muted">
              Beta(1,1) posterior with 30-day decay, fingerprint scoping, and 3/hr · 12/day budget. Trust is a policy signal from observed trials, not a reliability guarantee.
            </p>
          </div>
          {f5 && (
            <div className="flex flex-wrap gap-2 font-mono text-xs">
              <span className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-txt">Posterior: <strong className="text-cyanGlow">{f5.posterior_mean.toFixed(3)}</strong></span>
              <span className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-txt">5% CI: <strong className={f5.ci_lower_5pct >= 0.6 ? 'text-healthy' : 'text-degraded'}>{f5.ci_lower_5pct.toFixed(3)}</strong></span>
              <span className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-txt">n_eff: <strong>{f5.n_eff.toFixed(1)}</strong></span>
              <span className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-txt">Budget: <strong>{f5.budget_hour_remaining}/hr</strong></span>
            </div>
          )}
        </div>

        {snapshot.trust.frozen_chains.length > 0 && (
          <div className="p-3 rounded-lg bg-critical/10 border border-critical/40 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span className="text-critical font-semibold">Frozen Chains: {snapshot.trust.frozen_chains.join(', ')}</span>
            <div className="flex items-center gap-2">
              <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} className="w-20 px-2 py-1 rounded bg-panel border border-borderCol text-txt" />
              <button
                onClick={() => onUnfreezeChain('', pin)}
                className="px-2.5 py-1 rounded bg-panel border border-borderCol text-txt flex items-center gap-1 hover:border-healthy"
              >
                <Unlock className="w-3 h-3" /> Unfreeze All
              </button>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-panelAlt text-muted">
              <tr>
                <th className="px-3 py-2">Run ID</th>
                <th className="px-3 py-2">Action / Service</th>
                <th className="px-3 py-2">Fingerprint</th>
                <th className="px-3 py-2">Verify</th>
                <th className="px-3 py-2">Durable</th>
                <th className="px-3 py-2">Mode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderCol">
              {snapshot.trust.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-muted">
                    No trust trials recorded yet for this signature. Trigger a fault recovery from Overview to observe Beta posterior updates.
                  </td>
                </tr>
              ) : (
                snapshot.trust.rows.slice().reverse().map((r) => (
                  <tr key={r.run_id} className="hover:bg-panelAlt/40">
                    <td className="px-3 py-2 text-txt">{r.run_id} {r.is_fixture && <span className="text-degraded">[FIXTURE]</span>}</td>
                    <td className="px-3 py-2 text-txt">{r.action} ({r.service})</td>
                    <td className="px-3 py-2 text-muted">{r.fingerprint}</td>
                    <td className="px-3 py-2">{r.verify_pass ? <span className="text-healthy">PASS</span> : <span className="text-critical">FAIL</span>}</td>
                    <td className="px-3 py-2">{r.durable ? <span className="text-healthy">true</span> : <span className="text-critical">false</span>}</td>
                    <td className="px-3 py-2 text-muted">{r.is_auto ? 'auto' : 'human'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Proof Ledger Hash Chain */}
      <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-violetAccent" />
            <span className="text-sm font-semibold text-txt">Cryptographic Proof Ledger (SHA-256 Chain + Ed25519)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={downloadLedger}
              className="px-3 py-1.5 rounded-lg bg-panelAlt border border-borderCol text-xs font-mono text-txt flex items-center gap-1 hover:border-violetAccent"
            >
              <Download className="w-3.5 h-3.5" /> Export JSON
            </button>
            <button
              onClick={runVerify}
              className="px-3 py-1.5 rounded-lg bg-violetAccent text-white text-xs font-medium hover:opacity-90"
            >
              Verify Hash Chain Integrity
            </button>
          </div>
        </div>
        {(verifyMsg || snapshot.ledger.message) && (
          <div className={`p-2.5 rounded text-xs font-mono flex items-center gap-2 ${snapshot.ledger.valid ? 'bg-healthy/15 text-healthy' : 'bg-critical/15 text-critical'}`}>
            {snapshot.ledger.valid ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            <span>{verifyMsg || snapshot.ledger.message}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <div className="lg:col-span-6 overflow-x-auto overflow-y-auto h-[460px] border border-borderCol rounded-lg">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-panelAlt text-muted sticky top-0 z-10 border-b border-borderCol">
                <tr>
                  <th className="px-3 py-2">Seq</th>
                  <th className="px-3 py-2">Incident</th>
                  <th className="px-3 py-2">Entry Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderCol">
                {snapshot.ledger.entries.map((e) => (
                  <tr
                    key={e.seq}
                    onClick={() => setSelectedEntry(e)}
                    className={`cursor-pointer hover:bg-panelAlt/50 ${(selectedEntry?.seq ?? snapshot.ledger.entries[0]?.seq) === e.seq ? 'bg-violetAccent/15' : ''}`}
                  >
                    <td className="px-3 py-2 text-txt">#{e.seq}</td>
                    <td className="px-3 py-2 text-cyanGlow">{e.incident_id}</td>
                    <td className="px-3 py-2 text-muted truncate max-w-[180px]">{e.entry_hash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:col-span-6">
            <pre className="p-3 rounded-lg bg-codeBg border border-borderCol text-[11px] font-mono h-[460px] overflow-auto text-txt">
              {JSON.stringify(selectedEntry || snapshot.ledger.entries[0] || { note: 'Select a ledger entry' }, null, 2)}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
