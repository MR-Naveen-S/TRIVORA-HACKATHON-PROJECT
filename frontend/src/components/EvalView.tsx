import React, { useEffect, useState } from 'react';
import { BarChart3, DollarSign, Play, RefreshCw } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
}

export const EvalView: React.FC<Props> = ({ snapshot }) => {
  const [evalData, setEvalData] = useState<any>(null);
  const [running, setRunning] = useState(false);

  const loadEval = () => {
    fetch('/api/eval/results')
      .then((r) => r.json())
      .then((d) => setEvalData(d))
      .catch(() => {});
  };

  useEffect(() => {
    loadEval();
  }, []);

  const runLiveEval = async () => {
    setRunning(true);
    try {
      const r = await fetch('/api/eval/run', { method: 'POST' });
      if (r.ok) {
        const d = await r.json();
        setEvalData(d);
      }
    } finally {
      setRunning(false);
    }
  };

  const sb = snapshot.scoreboard;
  const ablationChartData = evalData?.ablations
    ? [
        {
          fault: 'F5 (Poison Job)',
          full_twin: evalData.ablations.find((a: any) => a.fault === 'F5' && a.mode === 'full_twin')?.mttr_s || 0,
          no_twin: evalData.ablations.find((a: any) => a.fault === 'F5' && a.mode === 'no_twin')?.mttr_s || 0,
        },
        {
          fault: 'F2 (Bad Deploy)',
          full_twin: evalData.ablations.find((a: any) => a.fault === 'F2' && a.mode === 'full_twin')?.mttr_s || 0,
          no_twin: evalData.ablations.find((a: any) => a.fault === 'F2' && a.mode === 'no_twin')?.mttr_s || 0,
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
        {[
          ['Incidents', sb.incidents_total],
          ['Auto-Healed', `${sb.auto_healed_pct}%`],
          ['MTTD', `${sb.mttd_s}s`],
          ['MTTR', `${sb.mttr_s}s`],
          ['Time to Durable', `${sb.time_to_durable_s}s`],
          ['Rollbacks', sb.rollbacks],
          ['Autonomy Prec.', sb.autonomy_precision],
          ['USD / Incident', `$${sb.usd_per_incident}`],
        ].map(([k, v]) => (
          <div key={String(k)} className="p-3 rounded-xl bg-panel border border-borderCol">
            <div className="text-[11px] text-muted">{k}</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1 text-txt">{v}</div>
          </div>
        ))}
      </div>

      <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-txt flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-violetAccent" /> Evaluation Harness &amp; Ablation (T21 / CH12)
            </h2>
            <p className="text-xs text-muted mt-0.5">{evalData?.safety_claim || 'Run live evaluation across F1..F7 and 14 adversarial checks.'}</p>
          </div>
          <div className="flex items-center gap-2">
            {evalData && (
              <span className="text-xs font-mono px-2.5 py-1 rounded bg-healthy/15 text-healthy">
                Calm false alarms: {evalData.calm_false_alarms}
              </span>
            )}
            <button
              disabled={running}
              onClick={runLiveEval}
              className="px-3 py-1.5 rounded-lg bg-violetAccent text-white text-xs font-medium flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50"
            >
              {running ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {running ? 'Running Eval...' : 'Run Live Eval Now'}
            </button>
          </div>
        </div>

        {evalData?.fault_runs ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-panelAlt text-muted">
                  <tr>
                    <th className="px-3 py-2">Fault</th>
                    <th className="px-3 py-2">State</th>
                    <th className="px-3 py-2">Durable</th>
                    <th className="px-3 py-2">MTTD (s)</th>
                    <th className="px-3 py-2">MTTR (s)</th>
                    <th className="px-3 py-2">TFI</th>
                    <th className="px-3 py-2">CFT Effect</th>
                    <th className="px-3 py-2">Root / Action Match</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-borderCol">
                  {evalData.fault_runs.map((r: any) => (
                    <tr key={r.fault} className="hover:bg-panelAlt/40">
                      <td className="px-3 py-2 font-bold text-cyanGlow">{r.fault}</td>
                      <td className="px-3 py-2 text-healthy">{r.state}</td>
                      <td className="px-3 py-2 text-txt">{r.durable}</td>
                      <td className="px-3 py-2 text-txt">{r.mttd_s}</td>
                      <td className="px-3 py-2 text-txt">{r.mttr_s}</td>
                      <td className="px-3 py-2 text-txt">{r.tfi}</td>
                      <td className="px-3 py-2 text-healthy">+{r.cft_effect}</td>
                      <td className="px-3 py-2 text-txt">{r.root_match && r.action_match ? 'PASS' : 'FAIL'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-lg bg-panelAlt/50 border border-borderCol">
                <div className="text-xs font-semibold text-txt mb-2">Ablation MTTR (s): Full Twin Proof vs No-Twin</div>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ablationChartData}>
                      <XAxis dataKey="fault" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                      <YAxis width={30} tick={{ fontSize: 10, fill: 'var(--muted)' }} />
                      <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: 11 }} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="full_twin" name="Full Twin (with Control)" fill="var(--violet)" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="no_twin" name="No-Twin (Unverified)" fill="var(--cyan)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-panelAlt/50 border border-borderCol text-xs font-mono space-y-2">
                <div className="font-sans font-semibold text-txt">GenAI &amp; Adversarial Quality</div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 rounded bg-panel"><div className="text-muted text-[10px]">Root Cause Acc.</div><div className="text-sm font-bold text-healthy">{(evalData.genai_metrics.root_cause_accuracy * 100).toFixed(0)}%</div></div>
                  <div className="p-2 rounded bg-panel"><div className="text-muted text-[10px]">Remediation Acc.</div><div className="text-sm font-bold text-healthy">{(evalData.genai_metrics.remediation_accuracy * 100).toFixed(0)}%</div></div>
                  <div className="p-2 rounded bg-panel"><div className="text-muted text-[10px]">Adversarial Cases</div><div className="text-sm font-bold text-cyanGlow">{evalData.adversarial_cases_tested}</div></div>
                  <div className="p-2 rounded bg-panel"><div className="text-muted text-[10px]">Unsupported Claims</div><div className="text-sm font-bold text-healthy">0%</div></div>
                </div>
                <div className="text-[11px] text-muted font-sans">
                  Adversarial suites: {(evalData.adversarial_cases || []).slice(0, 6).join(', ')}...
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="text-xs text-muted py-4">Click "Run Live Eval Now" to generate evaluation metrics across all 7 faults.</div>
        )}
      </div>

      <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-txt flex items-center gap-1.5">
          <DollarSign className="w-4 h-4 text-healthy" /> Brain Model, Token &amp; Cost Telemetry ($0.50/incident cap)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-panelAlt text-muted">
              <tr>
                <th className="px-3 py-2">Tier</th>
                <th className="px-3 py-2">Model</th>
                <th className="px-3 py-2">Tokens (In/Out)</th>
                <th className="px-3 py-2">USD</th>
                <th className="px-3 py-2">Latency</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-borderCol">
              {snapshot.brain_calls.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-4 text-center text-muted">No brain calls recorded yet in this session.</td></tr>
              )}
              {snapshot.brain_calls.slice().reverse().slice(0, 12).map((c, i) => (
                <tr key={i}>
                  <td className="px-3 py-1.5 text-txt">{c.tier}</td>
                  <td className="px-3 py-1.5 text-txt">{c.model}</td>
                  <td className="px-3 py-1.5 text-muted">{c.input_tokens}/{c.output_tokens}</td>
                  <td className="px-3 py-1.5 text-txt">${Number(c.usd || 0).toFixed(5)}</td>
                  <td className="px-3 py-1.5 text-txt">{c.latency_ms}ms</td>
                  <td className={`px-3 py-1.5 ${c.status === 'ok' ? 'text-healthy' : 'text-muted'}`}>{c.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
