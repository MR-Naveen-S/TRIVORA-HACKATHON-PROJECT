export interface ContainerInfo {
  id: string;
  name: string;
  service: string;
  namespace: string;
  tier: string;
  status: string;
  health: string;
  cpu_pct: number;
  cpu_limit: number;
  mem_mb: number;
  mem_limit_mb: number;
  mem_pct: number;
  restarts: number;
  uptime_s: number;
  image_tag: string;
  replicas: number;
  rps: number;
  p95_ms: number;
  error_rate: number;
  net_rx_kbps: number;
  net_tx_kbps: number;
  labels: Record<string, string>;
  incident_id?: string | null;
  is_root_candidate?: boolean;
  is_affected_downstream?: boolean;
  active_stage?: string | null;
}

export interface EvidenceItem {
  id: string;
  kind: 'm' | 'l' | 'e' | 'j' | 'q';
  source: string;
  ts: string;
  service: string;
  namespace: string;
  trusted: boolean;
  redacted_fields: string[];
  data: Record<string, any>;
}

export interface FixPlan {
  action: string;
  service: string;
  params: Record<string, any>;
  rationale: string;
}

export interface AlternativeHypothesis {
  cause: string;
  status: 'ruled_out' | 'unknown' | 'insufficient_evidence';
  evidence_ids: string[];
}

export interface DiagnosisData {
  what_happened: string;
  why_it_happened: string;
  root_service: string;
  symptom_class: string;
  confidence: number;
  blast_radius_guess: number;
  supporting_evidence: string[];
  contradicting_evidence: string[];
  alternative_hypotheses: AlternativeHypothesis[];
  missing_evidence: string[];
  plan_a: FixPlan;
  plan_b?: FixPlan | null;
}

export interface GateResult {
  gate: string;
  passed: boolean;
  autonomous_ok: boolean;
  reason: string;
}

export interface IncidentRecord {
  incident_id: string;
  opened_at: string;
  priority: string;
  state: string;
  root_service: string;
  services: string[];
  alert_ids: string[];
  evidence_ids: string[];
  grouping_reason: string;
  possible_relation: string;
  diagnosis: DiagnosisData | null;
  effective_confidence: number;
  rehearsal: {
    twin_fingerprint: string;
    isolation_checks: Record<string, boolean>;
    tfi: {
      tfi: number;
      signature_jaccard: number;
      shape_similarity: number;
      class_match: number;
      coverage: number;
      per_metric_fidelity: Record<string, number>;
      missing_signals: string[];
      required_metric: string;
      required_metric_ok: boolean;
      reason: string;
      band: string;
    };
    cft: {
      passed: boolean;
      control_skipped: boolean;
      control_skip_reason: string;
      effect: number;
      ci_lower: number;
      ci_upper: number;
      uncertainty_label: string;
      replicates: number;
      start_state_match: boolean;
      workload_match: boolean;
      candidate_absolute_health_ok: boolean;
      control: any | null;
      candidate: any;
      reason: string;
    };
  } | null;
  gates: GateResult[];
  selected_plan: FixPlan | null;
  plan_slot: string;
  plan_hash: string;
  risk: string;
  blast: {
    blast_radius: number;
    total_rps: number;
    affected_rps: number;
    inbound_rps_per_consumer: Record<string, number>;
    affected_services: string[];
    reason: string;
  } | null;
  autonomous: boolean;
  approval_status: string;
  approval_actor: string;
  approval_expires_at: string | null;
  verification: {
    passed: boolean;
    rollback_triggered: boolean;
    reason: string;
    conditions: Record<string, boolean>;
    good_ratio: number;
    last_4_good: boolean;
    samples: Array<{
      idx: number;
      ts: string;
      service_healthy: boolean;
      journey_ok: boolean;
      primary_ok: boolean;
      no_regression: boolean;
      no_new_incident: boolean;
      good: boolean;
      p95_ms: number;
      error_rate: number;
      queue_depth: number;
    }>;
  } | null;
  durability: string;
  trust_before?: TrustSummary;
  trust_update?: TrustSummary;
  failed_plans: Array<Record<string, any>>;
  cost_usd: number;
  mttd_s: number;
  mttr_s: number | null;
  time_to_durable_s: number | null;
  rollbacks: number;
  brain_tier?: string;
  brain_model?: string;
  timeline: Array<{ ts: string; from: string; to: string; actor: string; note: string }>;
  proof_bundle?: Record<string, any> | null;
  postmortem?: Record<string, any> | null;
}

export interface TrustSummary {
  signature_hash: string;
  action: string;
  alpha: number;
  beta: number;
  posterior_mean: number;
  ci_lower_5pct: number;
  n_eff: number;
  success_count: number;
  failure_count: number;
  budget_hour_remaining: number;
  budget_day_remaining: number;
  frozen: boolean;
  source_run_ids: string[];
  policy_note: string;
}

export interface SentinelSnapshot {
  mode: 'local' | 'cloud';
  ts: string;
  edge_online: boolean;
  cloud_connected: boolean;
  kill_switch: boolean;
  timing_profile: string;
  clusters: Array<{
    name: string;
    status: string;
    namespaces: string[];
    nodes: number;
    services: number;
    containers: number;
    cpu_pct: number;
    mem_pct: number;
    restarts: number;
  }>;
  prod_metrics: Record<string, any>;
  twin_metrics: Record<string, any>;
  journey: { ok: boolean; step: string; latency_ms: number; error: string; ts: string };
  metric_history: Array<{
    ts: string;
    rps: number;
    p95_ms: number;
    error_rate: number;
    queue_depth: number;
    api_mem_mb: number;
    db_cpu_pct: number;
    journey_ok: boolean;
  }>;
  containers: ContainerInfo[];
  warnings: Array<{
    service: string;
    metric: string;
    slope_per_sample: number;
    horizon_s: number;
    r_squared: number;
    message: string;
  }>;
  incidents: IncidentRecord[];
  active_incident: IncidentRecord | null;
  depmap: {
    services: string[];
    edges: Array<{ from: string; to: string }>;
    blast_api: any;
    blast_worker: any;
    blast_db: any;
  };
  evidence: {
    logs: EvidenceItem[];
    events: EvidenceItem[];
    metrics: EvidenceItem[];
    journeys: EvidenceItem[];
    queue: EvidenceItem[];
  };
  queue_rows: Array<Record<string, any>>;
  audit: Array<Record<string, any>>;
  trust: {
    f5_summary: TrustSummary | null;
    rows: Array<Record<string, any>>;
    frozen_chains: string[];
  };
  ledger: {
    valid: boolean;
    message: string;
    entries: Array<{
      seq: number;
      incident_id: string;
      ts: string;
      prev_hash: string;
      entry_hash: string;
      signature_b64: string;
      bundle: Record<string, any>;
    }>;
  };
  scoreboard: {
    incidents_total: number;
    auto_healed_count: number;
    auto_healed_pct: number;
    mttd_s: number;
    mttr_s: number;
    time_to_durable_s: number;
    rollbacks: number;
    autonomy_precision: number;
    usd_per_incident: number;
  };
  brain_calls: Array<Record<string, any>>;
  outbox: { pending: number; dropped_metrics: number };
  inventory?: {
    containers: any[];
    pods: any[];
    clusters: any[];
    deployments: any[];
    replica_sets: any[];
    services: any[];
    nodes: any[];
    spans?: any[];
  };
}
