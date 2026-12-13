// NEXTRACE AI — Shared TypeScript types for live session data
// These must stay in sync with backend/models/schemas.py

export interface PacketEvent {
  id?: string;          // assigned on frontend
  timestamp: string;
  protocol: string;
  src_ip: string;
  dst_ip: string;
  src_port: number;
  dst_port: number;
  packet_size: number;
  direction: string;
  classification: 'benign' | 'suspicious';
  payload_info?: string;
  /** Recorded-incident replay: detector finding this packet belongs to (e.g. "c2_beacon"). */
  hint?: string;
  /** Recorded-incident replay: when the packet was originally captured (ISO). */
  recorded_at?: string;
}

export interface TemporalState {
  window_start: number;
  window_end: number;
  window_seconds: number;
  packet_count: number;
  byte_count: number;
  flow_count: number;
  benign_count: number;
  suspicious_count: number;
  unique_src_ips: number;
  unique_dst_ips: number;
  unique_dst_ports: number;
  tcp_count: number;
  udp_count: number;
  icmp_count: number;
  dns_count: number;
  http_count: number;
  mean_packet_size: number;
  connection_rate: number;
  suspicious_ratio: number;
  /** True while the window is still filling (pushed every second); false for the closed window. */
  partial?: boolean;
  /** 0–1 share of the window elapsed. */
  window_progress?: number;
}

export interface SessionStatus {
  session_id: string;
  running: boolean;
  mode: DemoMode;
  start_time: string | null;
  packet_count: number;
  benign_count: number;
  suspicious_count: number;
  window_seconds: number;
  active_entities: string[];
  replay?: ReplayStatus | null;
  /** Stop pauses the run (all state kept on the server); Start resumes it. Only Reset clears it. */
  paused?: boolean;
  /** When the run was paused (ISO), null while running. */
  paused_at?: string | null;
  /** Total paused time of this run; elapsed traffic time leaves it out. */
  paused_total_seconds?: number;
  /** Traffic time of the run so far, excluding paused gaps (at the time of this status). */
  active_seconds?: number;
}

export interface ReplayFinding {
  index: number;
  type: string;
  stage: string;
  label: string;
  severity: string;
  reason: string;
  src_ip: string;
  dst_ip: string;
  port: number;
  recorded_ts: number;
  offset: number;
}

/** Progress of the attack capture behind the suspicious demo (internal; not shown in the UI). */
export interface ReplayStatus {
  case_id: string;
  title: string;
  subtitle: string;
  organisation: string;
  hosts: Record<string, string>;
  summary: string;
  source_url: string;
  credit: string;
  state: 'preparing' | 'playing' | 'paused' | 'complete' | 'error';
  error: string | null;
  elapsed: number;
  duration: number | null;
  speed: number | null;
  recorded_time: number | null;
  findings_reached: number;
  findings_total: number | null;
  latest_finding: ReplayFinding | null;
}

export interface WSMessage {
  type: 'packet_event' | 'temporal_state' | 'session_status' | 'forecast_update' | 'new_alert' | 'ping';
  data: Record<string, unknown>;
}

export interface LiveNode {
  id: string;
  ip: string;
  label: string;
  type: 'internal' | 'suspicious' | 'server' | 'external';
  x: number;
  y: number;
}

export interface LiveEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  suspicious: boolean;
  packetCount: number;
  bytes: number;
  lastSeen: string;
}

export type DemoMode    = 'benign' | 'suspicious';
export type WindowSecs  = 5 | 10 | 15 | 30 | 60;
