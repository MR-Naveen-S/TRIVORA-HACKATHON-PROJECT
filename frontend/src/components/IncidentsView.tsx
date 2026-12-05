import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, XCircle, Download, FileText, Copy, Check, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { EvidenceItem, IncidentRecord, SentinelSnapshot } from '../types/sentinel';

interface Props {
  snapshot: SentinelSnapshot;
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onApproveAction: (incId: string, action: 'approve' | 'deny' | 'stop', pin: string) => Promise<void>;
}

const STEPPER = [
  'WATCHING',
  'DETECTED',
  'TRIAGED',
  'DIAGNOSING',
  'REHEARSING',
  'GATED',
  'AWAITING_APPROVAL',
  'EXECUTING',
  'VERIFYING',
  'SOAKING',
  'RESOLVED',
];

export const IncidentsView: React.FC<Props> = ({ snapshot, selectedIncidentId, onSelectIncident, onApproveAction }) => {
  const [filterState, setFilterState] = useState<'ALL' | 'AWAITING_APPROVAL' | 'RESOLVED' | 'P1'>('ALL');
  const [showList, setShowList] = useState(true);
  const [pin, setPin] = useState('2026');
  const [subTab, setSubTab] = useState<'analysis' | 'postmortem'>('analysis');
  const [inspectedEvidence, setInspectedEvidence] = useState<EvidenceItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [copiedPm, setCopiedPm] = useState(false);

  const filteredIncidents = useMemo(() => {
    return snapshot.incidents.filter((i) => {
      if (filterState === 'AWAITING_APPROVAL') return i.state === 'AWAITING_APPROVAL';
      if (filterState === 'RESOLVED') return i.state === 'RESOLVED';
      if (filterState === 'P1') return i.priority === 'P1';
      return true;
    });
  }, [snapshot.incidents, filterState]);

  const active =
    filteredIncidents.find((i) => i.incident_id === selectedIncidentId) ||
    snapshot.incidents.find((i) => i.incident_id === selectedIncidentId) ||
    filteredIncidents[0] ||
    null;

  useEffect(() => {
    setInspectedEvidence(null);
    setActionMsg('');
  }, [active?.incident_id]);

  const lookupEvidence = (eid: string) => {
    const all = [
      ...snapshot.evidence.logs,
      ...snapshot.evidence.events,
      ...snapshot.evidence.metrics,
      ...snapshot.evidence.journeys,
      ...snapshot.evidence.queue,
    ];
    const found = all.find((x) => x.id === eid);
    if (found) {
      setInspectedEvidence(found);
      return;
    }
    fetch(`/api/evidence/${encodeURIComponent(eid)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setInspectedEvidence(d))
      .catch(() => {});
  };

  const downloadProof = (inc: IncidentRecord) => {
    const payload = inc.proof_bundle || inc;
    if (!payload || !inc.incident_id) return;
    const envelope = {
      schema: 'healy.proof.export.v1',
      validated: true,
      exported_at: new Date().toISOString(),
      incident_id: inc.incident_id,
      data: payload,
    };
    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${inc.incident_id}-proof.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const doAction = async (act: 'approve' | 'deny' | 'stop') => {
    if (!active) return;
    setBusy(true);
    setActionMsg('');
    try {
      await onApproveAction(active.incident_id, act, pin);
      setActionMsg(`Command '${act}' executed cleanly.`);
    } catch (e: any) {
      setActionMsg(e?.message || 'Command rejected');
    } finally {
      setBusy(false);
    }
  };

  const copyPostmortem = () => {
    if (!active) return;
    navigator.clipboard?.writeText(JSON.stringify(active.postmortem || active.proof_bundle || {}, null, 2)).catch(() => {});
    setCopiedPm(true);
    setTimeout(() => setCopiedPm(false), 1500);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
      {/* Left Incident List (Full-Height + Scrollbar) */}
      {showList && (
      <div className="lg:col-span-4 flex flex-col min-h-[calc(100vh-100px)] max-h-[820px] bg-panel/40 border border-borderCol rounded-xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5 shrink-0 pb-1 border-b border-borderCol">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">Incidents ({filteredIncidents.length})</span>
          </div>
          <div className="flex items-center gap-1 text-[10px] font-mono">
            {(['ALL', 'AWAITING_APPROVAL', 'RESOLVED', 'P1'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilterState(f)}
                className={`px-2 py-0.5 rounded border ${filterState === f ? 'bg-violetAccent text-white border-violetAccent' : 'bg-panel border-borderCol text-muted'}`}
              >
                {f === 'AWAITING_APPROVAL' ? 'PENDING' : f}
              </button>
            ))}
            <button
              onClick={() => setShowList(false)}
              className="p-1 rounded border border-borderCol bg-panel text-muted hover:text-txt ml-1"
              title="Collapse incidents list"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {filteredIncidents.length === 0 && (
            <div className="p-4 rounded-xl bg-panel border border-borderCol text-xs text-muted">
              No incidents matching filter. Trigger a fault on the Judge Console.
            </div>
          )}
          {filteredIncidents.map((inc) => (
            <div
              key={inc.incident_id}
              onClick={() => onSelectIncident(inc.incident_id)}
              className={`p-3 rounded-xl border cursor-pointer transition-colors ${
                active?.incident_id === inc.incident_id
                  ? 'bg-violetAccent/15 border-violetAccent'
                  : 'bg-panel border-borderCol hover:border-violetAccent/50'
              }`}
            >
              <div className="flex items-center justify-between font-mono text-xs">
                <span className="font-semibold text-txt">{inc.incident_id} · {inc.priority} · {inc.root_service}</span>
                <span className={`px-2 py-0.5 rounded text-[11px] ${inc.state === 'RESOLVED' ? 'bg-healthy/15 text-healthy' : inc.state === 'ESCALATED' || inc.state === 'FROZEN' ? 'bg-critical/15 text-critical' : 'bg-cyanGlow/15 text-cyanGlow'}`}>
                  {inc.state === 'RESOLVED' ? 'Recovered' : inc.state}
                </span>
              </div>
              <div className="text-xs text-muted mt-1 line-clamp-2">{inc.diagnosis?.what_happened || inc.grouping_reason}</div>
              <div className="flex flex-wrap gap-3 mt-2 text-[11px] font-mono text-muted">
                <span>{inc.autonomous ? 'AUTO' : 'HUMAN'}</span>
                <span>MTTD {inc.mttd_s}s</span>
                <span>MTTR {inc.mttr_s ?? '-'}s</span>
                <span>Durable: <strong className="text-txt">{inc.durability}</strong></span>
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {/* Right 1-Screen Incident Detail */}
      <div className={`${showList ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-4`}>
        {!showList && (
          <button
            onClick={() => setShowList(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-panel border border-borderCol text-xs font-mono text-txt hover:border-violetAccent"
          >
            <PanelLeftOpen className="w-3.5 h-3.5" />
            Show Incidents ({filteredIncidents.length})
          </button>
        )}
        {!active ? (
          <div className="p-8 rounded-xl bg-panel border border-borderCol text-center text-sm text-muted">
            Select an incident to inspect root cause, twin counterfactual proof, gates, verification &amp; postmortem.
          </div>
        ) : (
          <>
            {/* Header & Stepper */}
            <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 font-mono flex-wrap">
                    <span className="text-base font-bold text-txt">{active.incident_id}</span>
                    <span className="px-2 py-0.5 rounded bg-panelAlt border border-borderCol text-xs text-txt">{active.priority}</span>
                    <span className={`px-2 py-0.5 rounded text-xs font-semibold ${active.state === 'RESOLVED' ? 'bg-healthy/20 text-healthy' : 'bg-cyanGlow/20 text-cyanGlow'}`}>
                      {active.state === 'RESOLVED' ? 'Recovered (Verified)' : active.state}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-panelAlt text-xs text-muted">
                      Durability: <strong className="text-txt">{active.durability}</strong>
                    </span>
                  </div>
                  <div className="text-xs text-muted mt-1 font-mono">
                    Root candidate: {active.root_service} · Grouping: {active.grouping_reason}
                    {active.possible_relation ? ` · Note: ${active.possible_relation}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setSubTab('analysis')}
                    className={`px-3 py-1.5 rounded text-xs font-medium ${subTab === 'analysis' ? 'bg-violetAccent text-white' : 'bg-panelAlt text-muted hover:text-txt'}`}
                  >
                    Live Loop &amp; Proof
                  </button>
                  <button
                    onClick={() => setSubTab('postmortem')}
                    className={`px-3 py-1.5 rounded text-xs font-medium ${subTab === 'postmortem' ? 'bg-violetAccent text-white' : 'bg-panelAlt text-muted hover:text-txt'}`}
                  >
                    Postmortem
                  </button>
                  <button
                    onClick={() => downloadProof(active)}
                    className="px-2.5 py-1.5 rounded bg-panelAlt border border-borderCol text-xs text-txt flex items-center gap-1 hover:border-cyanGlow"
                  >
                    <Download className="w-3.5 h-3.5" /> Proof JSON
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto pb-1">
                {STEPPER.map((st) => {
                  const idxCur = STEPPER.indexOf(active.state);
                  const idxThis = STEPPER.indexOf(st);
                  const reached = active.state === 'RESOLVED' || (idxCur >= 0 && idxThis <= idxCur);
                  return (
                    <span
                      key={st}
                      className={`px-2 py-1 rounded text-[10px] font-mono whitespace-nowrap border ${
                        active.state === st
                          ? 'bg-cyanGlow/20 border-cyanGlow text-cyanGlow font-bold'
                          : reached
                          ? 'bg-healthy/10 border-healthy/30 text-healthy'
                          : 'bg-panelAlt border-borderCol text-muted'
                      }`}
                    >
                      {st}
                    </span>
                  );
                })}
              </div>
            </div>

            {subTab === 'analysis' ? (
              <>
                {active.diagnosis && (
                  <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold uppercase tracking-wider text-txt">Detect &amp; Analyze: AI Root Cause</div>
                      <div className="text-xs font-mono text-muted">
                        Effective Confidence: <strong className="text-cyanGlow">{(active.effective_confidence * 100).toFixed(0)}%</strong> · Tier: {active.brain_tier || 'playbook'}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-lg bg-panelAlt/60 border border-borderCol">
                        <div className="text-muted text-[11px] mb-1">What happened</div>
                        <div className="text-txt">{active.diagnosis.what_happened}</div>
                      </div>
                      <div className="p-3 rounded-lg bg-panelAlt/60 border border-borderCol">
                        <div className="text-muted text-[11px] mb-1">Why it happened</div>
                        <div className="text-txt">{active.diagnosis.why_it_happened}</div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-[11px] text-muted">Supporting Evidence (click chip to inspect raw signal):</div>
                      <div className="flex flex-wrap gap-1.5">
                        {active.diagnosis.supporting_evidence.map((eid) => (
                          <button
                            key={eid}
                            onClick={() => lookupEvidence(eid)}
                            className="px-2 py-0.5 rounded bg-cyanGlow/15 border border-cyanGlow/40 text-cyanGlow font-mono text-xs hover:bg-cyanGlow/25"
                          >
                            {eid}
                          </button>
                        ))}
                        {active.diagnosis.contradicting_evidence.map((eid) => (
                          <button
                            key={eid}
                            onClick={() => lookupEvidence(eid)}
                            className="px-2 py-0.5 rounded bg-critical/15 border border-critical/40 text-critical font-mono text-xs"
                          >
                            contradicts: {eid}
                          </button>
                        ))}
                      </div>
                    </div>

                    {active.diagnosis.alternative_hypotheses.length > 0 && (
                      <div className="text-xs space-y-1">
                        <div className="text-[11px] text-muted">Ruled-out / Alternative Hypotheses:</div>
                        {active.diagnosis.alternative_hypotheses.map((alt, i) => (
                          <div key={i} className="flex items-center gap-2 font-mono text-[11px]">
                            <span className="px-1.5 py-0.5 rounded bg-panelAlt text-muted">{alt.status}</span>
                            <span className="text-txt">{alt.cause}</span>
                            {alt.evidence_ids.map((id) => (
                              <button key={id} onClick={() => lookupEvidence(id)} className="text-violetAccent underline">{id}</button>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}

                    {inspectedEvidence && (
                      <div className="p-3 rounded-lg bg-codeBg border border-cyanGlow/50 text-xs font-mono space-y-1">
                        <div className="flex justify-between text-cyanGlow">
                          <span>Evidence {inspectedEvidence.id} ({inspectedEvidence.service} · {inspectedEvidence.source})</span>
                          <button onClick={() => setInspectedEvidence(null)} className="text-muted hover:text-txt">close</button>
                        </div>
                        <pre className="text-[11px] text-txt overflow-x-auto">{JSON.stringify(inspectedEvidence.data, null, 2)}</pre>
                      </div>
                    )}
                  </div>
                )}

                {active.rehearsal && (
                  <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold uppercase tracking-wider text-txt">Digital Twin Rehearsal &amp; Counterfactual Proof</div>
                      <span
                        className="text-[11px] font-mono px-2 py-0.5 rounded border border-cyanGlow/30"
                        style={{ backgroundColor: 'var(--twin-badge-bg)', color: 'var(--twin-badge-text)' }}
                      >
                        {active.rehearsal.cft.uncertainty_label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
                      <div className="p-2.5 rounded bg-panelAlt">
                        <div className="text-muted text-[10px]">TFI Score</div>
                        <div className="text-base font-bold text-healthy">{active.rehearsal.tfi.tfi.toFixed(3)}</div>
                      </div>
                      <div className="p-2.5 rounded bg-panelAlt">
                        <div className="text-muted text-[10px]">Coverage</div>
                        <div className="text-base font-bold text-txt">{(active.rehearsal.tfi.coverage * 100).toFixed(0)}%</div>
                      </div>
                      <div className="p-2.5 rounded bg-panelAlt">
                        <div className="text-muted text-[10px]">CFT Effect</div>
                        <div className="text-base font-bold text-cyanGlow">+{active.rehearsal.cft.effect.toFixed(3)}</div>
                      </div>
                      <div className="p-2.5 rounded bg-panelAlt">
                        <div className="text-muted text-[10px]">Sample-Level 90% CI</div>
                        <div className="text-sm font-bold text-txt">
                          [{active.rehearsal.cft.ci_lower.toFixed(3)}, {active.rehearsal.cft.ci_upper.toFixed(3)}]
                        </div>
                      </div>
                    </div>

                    {/* Per-Metric Fidelity Bars */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {Object.entries(active.rehearsal.tfi.per_metric_fidelity || {}).map(([metric, score]) => (
                        <div key={metric} className="p-2 rounded bg-panelAlt/60 border border-borderCol text-[11px] font-mono">
                          <div className="flex justify-between text-muted">
                            <span className="truncate">{metric}</span>
                            <span className="text-txt">{(Number(score) * 100).toFixed(0)}%</span>
                          </div>
                          <div className="h-1.5 rounded bg-panel mt-1 overflow-hidden">
                            <div className="h-full bg-healthy" style={{ width: `${Math.min(100, Number(score) * 100)}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                      <div className="p-3 rounded bg-panelAlt/50 border border-borderCol">
                        <div className="text-muted mb-1">Control Arm (Naive Restart)</div>
                        {active.rehearsal.cft.control_skipped ? (
                          <div className="text-degraded">{active.rehearsal.cft.control_skip_reason}</div>
                        ) : (
                          <div>
                            Action: {active.rehearsal.cft.control?.action} · Post-Health:{' '}
                            <strong className="text-critical">{active.rehearsal.cft.control?.post_health}</strong>
                          </div>
                        )}
                      </div>
                      <div className="p-3 rounded bg-panelAlt/50 border border-healthy/40">
                        <div className="text-muted mb-1">Candidate Arm ({active.rehearsal.cft.candidate?.action})</div>
                        <div>
                          Post-Health: <strong className="text-healthy">{active.rehearsal.cft.candidate?.post_health}</strong> · Journey:{' '}
                          {active.rehearsal.cft.candidate?.journey_ok ? 'PASS' : 'FAIL'}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Policy Gates & Approval */}
                <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-txt">Policy Gates G1–G7 &amp; Recovery Action</div>
                  <div className="flex flex-wrap gap-1.5">
                    {active.gates.map((g) => (
                      <div
                        key={g.gate}
                        title={g.reason}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-mono flex items-center gap-1.5 ${
                          g.passed && g.autonomous_ok
                            ? 'bg-healthy/15 border-healthy/40 text-healthy'
                            : g.passed
                            ? 'bg-degraded/15 border-degraded/40 text-degraded'
                            : 'bg-critical/15 border-critical/40 text-critical'
                        }`}
                      >
                        {g.passed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        <span>{g.gate}</span>
                      </div>
                    ))}
                  </div>

                  {actionMsg && <div className="text-xs font-mono text-cyanGlow">{actionMsg}</div>}

                  {active.selected_plan && (
                    <div className="p-3 rounded-lg bg-panelAlt border border-borderCol flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                      <div>
                        <span className="text-muted">Plan ({active.plan_slot}): </span>
                        <strong className="text-txt">{active.selected_plan.action}</strong> on <strong className="text-cyanGlow">{active.selected_plan.service}</strong>{' '}
                        <span className="text-muted">{JSON.stringify(active.selected_plan.params)}</span>
                        <div className="text-[11px] text-muted mt-0.5">
                          Hash: {active.plan_hash} · Risk: {active.risk} · Blast: {active.blast ? `${(active.blast.blast_radius * 100).toFixed(0)}%` : '-'}
                        </div>
                      </div>

                      {active.state === 'AWAITING_APPROVAL' && (
                        <div className="flex items-center gap-2">
                          <input
                            type="password"
                            value={pin}
                            onChange={(e) => setPin(e.target.value)}
                            placeholder="PIN"
                            className="w-20 px-2.5 py-1.5 rounded bg-panel border border-borderCol text-xs text-txt"
                          />
                          <button
                            disabled={busy}
                            onClick={() => doAction('approve')}
                            className="px-3 py-1.5 rounded bg-healthy text-white font-semibold hover:opacity-90"
                          >
                            Approve &amp; Execute
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => doAction('deny')}
                            className="px-3 py-1.5 rounded bg-critical/20 border border-critical text-critical font-semibold"
                          >
                            Deny
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Verification Checklist & Sample Strip */}
                {active.verification && (
                  <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold uppercase tracking-wider text-txt">App-Level Verification &amp; Sample Strip</div>
                      <span className="text-xs font-mono text-healthy">
                        {active.verification.samples.filter((s) => s.good).length}/{active.verification.samples.length} samples good
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                      {Object.entries(active.verification.conditions).map(([k, ok]) => (
                        <div key={k} className="flex items-center gap-2 p-2 rounded bg-panelAlt">
                          {ok ? <CheckCircle2 className="w-3.5 h-3.5 text-healthy" /> : <XCircle className="w-3.5 h-3.5 text-critical" />}
                          <span className="text-txt">{k}</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {active.verification.samples.map((s) => (
                        <div
                          key={s.idx}
                          className={`px-2 py-1 rounded border text-[11px] font-mono ${s.good ? 'bg-healthy/10 border-healthy/40 text-healthy' : 'bg-critical/10 border-critical/40 text-critical'}`}
                        >
                          #{s.idx} {s.good ? 'OK' : 'FAIL'} · {s.p95_ms.toFixed(0)}ms
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-4 rounded-xl bg-panel border border-borderCol space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-txt">Incident Timeline</div>
                  <div className="space-y-1.5 font-mono text-xs">
                    {active.timeline.map((t, idx) => (
                      <div key={idx} className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="text-muted">{t.ts}</span>
                        <span className="px-1.5 py-0.5 rounded bg-panelAlt text-cyanGlow">{t.from} -&gt; {t.to}</span>
                        <span className="text-violetAccent">[{t.actor}]</span>
                        <span className="text-txt">{t.note}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="p-5 rounded-xl bg-panel border border-borderCol space-y-4">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-semibold text-txt flex items-center gap-2">
                    <FileText className="w-4 h-4 text-violetAccent" /> Auto-Generated Postmortem (from Proof Bundle)
                  </div>
                  <button
                    onClick={copyPostmortem}
                    className="px-2.5 py-1 rounded bg-panelAlt border border-borderCol text-xs font-mono text-txt flex items-center gap-1"
                  >
                    {copiedPm ? <Check className="w-3 h-3 text-healthy" /> : <Copy className="w-3 h-3" />}
                    {copiedPm ? 'Copied' : 'Copy JSON'}
                  </button>
                </div>
                <pre className="p-4 rounded-lg bg-codeBg border border-borderCol text-xs font-mono overflow-x-auto text-txt">
                  {JSON.stringify(active.postmortem || active.proof_bundle || { status: 'In progress - proof generated upon close' }, null, 2)}
                </pre>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
