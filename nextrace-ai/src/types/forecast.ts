// NEXTRACE AI — Forecast TypeScript Types
// Mirrors backend/models/schemas.py ForecastResult

export interface StageProbability {
  stage: string;
  probability: number;
}

export interface FeatureContribution {
  feature: string;
  value: number;
  weight: number; // 0–1 relative importance
}

export interface StateSequenceEntry {
  timestamp: number;   // Unix epoch float
  stage: string;
  window_end: number | string;
}

export interface ForecastResult {
  current_stage: string;
  predicted_next_stage: string;
  confidence: number;           // 0.0 – 1.0
  time_window: string;
  target: string;
  supporting_features: string[];
  feature_contributions: FeatureContribution[];
  state_sequence: StateSequenceEntry[];
  is_benign: boolean;
  demo_label: string;
  stage_probabilities: StageProbability[];
  /** Early forecast from the first, still-filling window — replaced when that window closes. */
  provisional?: boolean;
  replay?: boolean;
}

export const ATTACK_STAGES = [
  'Reconnaissance',
  'Initial Access',
  'Lateral Movement',
  'Data Exfiltration',
] as const;

export type AttackStage = typeof ATTACK_STAGES[number];

