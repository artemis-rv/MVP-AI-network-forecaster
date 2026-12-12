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

  async startLive(body: { mode: string; window_seconds: number }): Promise<{ message: string; status: SessionStatus }> {
    return request('/api/live/start', {
      method: 'POST',
      headers: liveHeaders(),
      body: JSON.stringify(body),
    });
  },

  async stopLive(): Promise<{ message: string; status: SessionStatus }> {
    return request('/api/live/stop', { method: 'POST', headers: liveHeaders() });
  },

  async resetLive(): Promise<{ message: string; status: SessionStatus }> {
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

  /** Ask the local assistant model; rejects (503) when it is unavailable so the caller can fall back. */
  async assistantChat(body: AssistantChatRequest): Promise<{ answer: string; model: string }> {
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

export interface AssistantChatRequest {
  question: string;
  history: { role: 'user' | 'assistant'; text: string }[];
  facts: {
    /** Signed-in role; the server drops every section the role cannot open. */
    role: 'soc' | 'admin';
    mode: 'benign' | 'suspicious' | null;
    running: boolean;
    selected_ip: string | null;
    totals: ExplainRequest['totals'];
    forecast: {
      current_stage: string; predicted_next_stage: string; confidence: number; is_benign: boolean;
      target: string | null; time_window: string | null; evidence: string[];
    } | null;
    attack_path: { attacker: string | null; victim: string | null; next_target: string | null } | null;
    entities: { ip: string; risk: 'High' | 'Medium' | 'Low'; status: string; role: string | null; activities: number }[];
    activities: ExplainActivityFacts[];
    observed_stages: string[];
    alert_counts: Record<string, number>;
    alerts: { id: string; title: string; severity: string; status: string; source_ip: string | null; destination_ip: string | null; event_count: number }[];
    findings: { host: string | null; summary: string; current_stage: string; predicted_next: string }[];
    reports: { title: string; type: string; generated: string; finding_count: number; top_findings: string[] }[];
    pcap: {
      file: string;
      captured: string | null;
      totals: ExplainRequest['totals'];
      stages: string[];
      activity_count: number;
      top_sources: string[];
      top_destinations: string[];
      activities: ExplainActivityFacts[];
    } | null;
    /** Project-wide search hits for the question's words (live and forensic kept apart by `source`). */
    matches: AssistantMatch[];
    requested: ('alerts' | 'findings' | 'reports' | 'pcap')[];
  };
}

export interface AssistantMatch {
  source: 'live' | 'forensic' | 'alerts' | 'reports' | 'investigation' | 'forecast' | 'page';
  kind: string;
  title: string;
  detail: string;
  page: string;
}

export interface ExplainResponse {
  explanation: string;
  source: 'llm' | 'template';
  model: string | null;
}



