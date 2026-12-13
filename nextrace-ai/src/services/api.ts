// NEXTRACE AI — REST API Service
// All calls go through this module so the base URL is configured in one place.

import type { SessionStatus } from '@/types/live';
import type { ForecastResult } from '@/types/forecast';
import type {
  Report,
  ReportListResponse,
  GenerateReportResponse,
  FindingsResponse,
} from '@/types/report';
import type { Alert, AlertStats, AlertStatus } from '@/types/alert';
import type { AlertGroup, AlertHost, AlertKind, AlertMention, AlertSpan } from '@/lib/alertFacts';
import { getClientId } from '@/utils/clientId';

const BASE = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000';

/** Build WebSocket URL for this browser tab's isolated session. */
export function getLiveWsUrl(): string {
  const wsBase = BASE.replace(/^http/, 'ws');
  return `${wsBase}/ws/live/${getClientId()}`;
}

/** Headers required by every live-session REST call. */
function liveHeaders(): Record<string, string> {
  return { 'Content-Type': 'application/json', 'X-Client-Id': getClientId() };
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`API ${path} → ${res.status}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

export const apiService = {
  async checkHealth(): Promise<{ status: string; mode: string }> {
    return request('/api/health');
  },

  async getLiveStatus(): Promise<SessionStatus> {
    return request('/api/live/status', { headers: liveHeaders() });
  },

  /** Starts a new run, or resumes the stopped one (result 'resumed'). 409 if a stopped run has other settings. */
  async startLive(body: { mode: string; window_seconds: number }): Promise<{ message: string; result: 'started' | 'resumed' | 'running'; status: SessionStatus }> {
    return request('/api/live/start', {
      method: 'POST',
      headers: liveHeaders(),
      body: JSON.stringify(body),
    });
  },

  /** Pauses the run; the server keeps all of it until reset. status is null when this client has no session. */
  async stopLive(): Promise<{ message: string; status: SessionStatus | null }> {
    return request('/api/live/stop', { method: 'POST', headers: liveHeaders() });
  },

  /** Clears the run; the next start begins a new one. */
  async resetLive(): Promise<{ message: string; status: SessionStatus | null }> {
    return request('/api/live/reset', { method: 'POST', headers: liveHeaders() });
  },

  async getLiveSummary(): Promise<SessionStatus> {
    return request('/api/live/summary', { headers: liveHeaders() });
  },

  async getForecast(): Promise<ForecastResult> {
    return request('/api/forecast/current');
  },

  // ── Simulator — isolated from all live/forecast/historical methods ─

  async getScenarios(): Promise<import('@/types/simulator').ScenariosResponse> {
    return request('/api/simulator/scenarios');
  },

  async startSimulation(body: {
    scenario: string; k: number; window_seconds: number; speed: number;
  }): Promise<import('@/types/simulator').SimulatorStateResponse> {
    return request('/api/simulator/start', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  async getSimulatorStatus(simulationId: string): Promise<import('@/types/simulator').SimulatorStateResponse> {
    return request(`/api/simulator/${simulationId}/status`);
  },

  async pauseSimulation(simulationId: string): Promise<import('@/types/simulator').SimulatorStateResponse> {
    return request(`/api/simulator/${simulationId}/pause`, { method: 'POST' });
  },

  async resumeSimulation(simulationId: string): Promise<import('@/types/simulator').SimulatorStateResponse> {
    return request(`/api/simulator/${simulationId}/resume`, { method: 'POST' });
  },

  async stopSimulation(simulationId: string): Promise<import('@/types/simulator').SimulatorStateResponse> {
    return request(`/api/simulator/${simulationId}/stop`, { method: 'POST' });
  },

  async resetSimulation(simulationId: string): Promise<import('@/types/simulator').SimulatorStateResponse> {
    return request(`/api/simulator/${simulationId}/reset`, { method: 'POST' });
  },

  async nextStep(simulationId: string): Promise<import('@/types/simulator').SimulatorStateResponse> {
    return request(`/api/simulator/${simulationId}/next`, { method: 'POST' });
  },

  async getSimulatorResult(simulationId: string): Promise<import('@/types/simulator').SimulatorResult> {
    return request(`/api/simulator/${simulationId}/result`);
  },

  // ── Reports — isolated from all live/forecast/historical/simulator methods ─

  async getHistoricalFindings(jobId: string): Promise<FindingsResponse> {
    return request(`/api/reports/historical/${jobId}/findings`);
  },

  async getSimulationFindings(simulationId: string): Promise<FindingsResponse> {
    return request(`/api/reports/simulation/${simulationId}/findings`);
  },

  async generateHistoricalReport(jobId: string): Promise<GenerateReportResponse> {
    return request(`/api/reports/historical/${jobId}/generate`, { method: 'POST' });
  },

  async generateSimulationReport(simulationId: string): Promise<GenerateReportResponse> {
    return request(`/api/reports/simulation/${simulationId}/generate`, { method: 'POST' });
  },

  async getReport(reportId: string): Promise<Report> {
    return request(`/api/reports/${reportId}`);
  },

  async getReportList(): Promise<ReportListResponse> {
    return request('/api/reports/list');
  },

  // ── ALERTS API (Phase 10) ──────────────────────────────────────────────────

  async getAlerts(params?: Record<string, string>): Promise<{ alerts: Alert[]; total: number }> {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request(`/api/alerts${qs}`);
  },

  async getAlertStats(): Promise<AlertStats> {
    return request(`/api/alerts/stats`);
  },

  async getAlert(alertId: string): Promise<Alert> {
    return request(`/api/alerts/${encodeURIComponent(alertId)}`);
  },

  async acknowledgeAlert(alertId: string): Promise<Alert> {
    return request(`/api/alerts/${encodeURIComponent(alertId)}/acknowledge`, { method: 'POST' });
  },

  async resolveAlert(alertId: string): Promise<Alert> {
    return request(`/api/alerts/${encodeURIComponent(alertId)}/resolve`, { method: 'POST' });
  },

  async updateAlert(alertId: string, updates: {
    status?: AlertStatus;
    assigned_to?: string | null;
    event_count?: number;
    last_seen?: string;
    confidence?: number;
    affected_assets?: string[];
  }): Promise<Alert> {
    return request(`/api/alerts/${encodeURIComponent(alertId)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async reopenAlert(alertId: string): Promise<Alert> {
    return request(`/api/alerts/${encodeURIComponent(alertId)}/reopen`, { method: 'POST' });
  },

  async createAlert(data: Partial<Alert> & { dedupe_key?: string }): Promise<Alert> {
    return request('/api/alerts', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  /** Plain-language explanation of grouped activities (LLM when configured on the server, template otherwise). */
  async explain(body: ExplainRequest): Promise<ExplainResponse> {
    return request('/api/explain', { method: 'POST', body: JSON.stringify(body) });
  },

  /** Whether the local (Ollama) assistant model is configured and running on the backend machine. */
  async assistantStatus(): Promise<AssistantStatus> {
    return request('/api/assistant/status');
  },

  /** Ask the local assistant model; rejects (503) when it is unavailable, (429) when asked too fast. */
  async assistantChat(body: AssistantChatRequest): Promise<{ answer: string; model: string; area: AssistantArea }> {
    return request('/api/assistant/chat', { method: 'POST', body: JSON.stringify(body) });
  },
};

export interface ExplainActivityFacts {
  id: string;
  category: string;
  label: string;
  severity: string;
  stage: string;
  sources: string[];
  targets: string[];
  ports: number[];
  event_count: number;
  duration_seconds: number;
  bytes: number | null;
  mitre_id: string | null;
}

export interface ExplainRequest {
  context: 'historical' | 'live' | 'investigation';
  totals: { packets: number; flows: number; duration_seconds: number };
  activities: ExplainActivityFacts[];
}

export interface AssistantStatus {
  enabled: boolean;
  model: string | null;
  reason: string | null;
}

/** Which data area a turn of the conversation was about (decided by the server). */
export type AssistantArea = 'live' | 'forensic' | 'both' | 'other';

export interface AssistantAction {
  priority: 'Immediate' | 'Next' | 'Follow-up';
  action: string;
  activities: string[];
}

export interface AssistantEntity {
  ip: string; risk: 'High' | 'Medium' | 'Low'; status: string; role: string | null; activities: number;
}

export interface AssistantAlert {
  id: string; title: string; severity: string; status: string;
  source_ip: string | null; destination_ip: string | null; event_count: number; raised: string;
}

export interface AssistantAlertDetail extends AssistantAlert {
  category: string; confidence: number; explanation: string; actions: string[]; assets: string[]; last_seen: string;
}

export interface AssistantReportDetail {
  id: string; title: string; type: 'historical' | 'simulation' | 'live'; generated: string; demo: boolean;
  finding_count: number; severity: string | null; figures: string[]; summary: string[]; findings: string[];
  actions: string[]; next_steps: string[]; hosts: string[];
}

/** Attackers, victims and compromised pivots over all activities; the totals count what the lists cut. */
export interface AssistantSides {
  attackers: string[]; attacker_total: number; victims: string[]; victim_total: number;
  pivots: string[]; pivot_total: number;
}

export interface AssistantPcap {
  file: string;
  demo: boolean;
  evidence_status: 'VERIFIED' | 'SIMULATED' | 'UNAVAILABLE' | null;
  captured: string | null;
  totals: ExplainRequest['totals'];
  protocols: string[];
  stages: string[];
  activity_count: number;
  top_sources: string[];
  top_destinations: string[];
  activities: ExplainActivityFacts[];
  hosts: AssistantEntity[];
  assets: { ip: string; role: string; impact: string; severity: string }[];
  actions: AssistantAction[];
  action_count: number;
  next_steps: string[];
  indicators: string[];
  indicator_count: number;
  lead_activity: string | null;
  host_count: number;
  asset_count: number;
  sides: AssistantSides;
  timeline: string[];
}

export interface AssistantBenchmark {
  dataset: string; selected: string; baseline: string; splits: string[]; planned: string[];
  reason: string;
  tasks: { name: string; target: string; positive_test: string; note: string }[];
  rows: {
    task: string; split: 'Test' | 'Validation'; model: string; accuracy: number; precision: number;
    recall: number; f1: number; fpr: number; roc_auc: number; pr_auc: number;
  }[];
}

export interface AssistantChatRequest {
  question: string;
  history: { role: 'user' | 'assistant'; text: string; area: AssistantArea | null; page: string | null }[];
  facts: {
    /** Signed-in role; the server drops every section the role cannot open. */
    role: 'soc' | 'admin';
    page: string;
    /** What is open on screen: resolves "this" and "here". */
    open: { host: string | null; activity_id: string | null; alert_id: string | null; report_id: string | null };
    mode: 'benign' | 'suspicious' | null;
    running: boolean;
    /** Stopped with Stop and resumable (Start continues it); only Reset ends the run. */
    paused?: boolean;
    totals: ExplainRequest['totals'];
    forecast: {
      current_stage: string; predicted_next_stage: string; confidence: number; is_benign: boolean;
      target: string | null; time_window: string | null; evidence: string[];
    } | null;
    attack_path: { attacker: string | null; victim: string | null; next_target: string | null } | null;
    entities: AssistantEntity[];
    activities: ExplainActivityFacts[];
    actions: AssistantAction[];
    observed_stages: string[];
    findings: { host: string | null; summary: string; current_stage: string; predicted_next: string }[];
    alert_scope: 'current run' | 'all runs';
    demo_alerts: boolean;
    alert_counts: Record<string, number>;
    alert_severity: Record<string, number>;
    /** The first of all alerts in the order to handle them; the counts below cover every alert. */
    alerts: AssistantAlert[];
    open_alert: AssistantAlertDetail | null;
    top_alert: AssistantAlertDetail | null;
    named_alerts: AssistantAlertDetail[];
    asked_alerts: AssistantAlert[];
    unclear_alert_ids: string[];
    alert_span: AlertSpan | null;
    alert_mentions: AlertMention[];
    unknown_alert_ids: string[];
    alert_first_reason: string;
    alert_groups: AlertGroup[];
    alert_kinds: AlertKind[];
    alert_kinds_absent: string[];
    alert_hosts: AlertHost<AssistantAlert>[];
    alert_host_total: number;
    alert_logins: AssistantAlert[];
    alert_login_total: number;
    dashboard: {
      total_alerts: number; high_risk_entities: number; resolved: number; top_tactic: string | null;
      severity: Record<string, number>; tactics: string[];
    } | null;
    reports: { title: string; type: string; generated: string; finding_count: number; top_findings: string[] }[];
    report_details: AssistantReportDetail[];
    pcap: AssistantPcap | null;
    simulation: {
      /** Which hosts the simulation runs on: the live ones, or the built-in sample topology. */
      topology: 'live hosts' | 'sample' | null;
      status: 'idle' | 'running' | 'paused' | 'completed'; step: number; horizon: number;
      compromised: string[]; steps: string[]; projected: string[];
    } | null;
    benchmark: AssistantBenchmark | null;
    users: { name: string; role: string; status: string; last_active: string }[];
    system: {
      banner: string; services: string[]; resources: string[]; jobs: string; events: string[]; dashboard: string[];
    } | null;
    matches: AssistantMatch[];
    /** Real totals behind the capped lists above. */
    activity_count: number;
    urgent_count: number;
    suspicious_packets: number;
    benign_packets: number;
    entity_count: number;
    sides: AssistantSides | null;
    timeline: string[];
    alert_filter: string;
    report_count: number;
    user_count: number;
    active_user_count: number;
  };
}

export interface AssistantMatch {
  source: 'live' | 'forensic' | 'alerts' | 'reports' | 'investigation' | 'forecast' | 'page';
  kind: string;
  title: string;
  detail: string;
  page: string;
  /** For a report or one of its findings: which data it was built from. */
  area: 'live' | 'forensic' | 'simulation' | null;
}

export interface ExplainResponse {
  explanation: string;
  source: 'llm' | 'template';
  model: string | null;
}



