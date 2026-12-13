// NEXTRACE AI — Colour means risk. The one mapping from a score, a severity or a forecast to a tone.
// The colours themselves are the --risk-* variables in index.css (light and dark).
//   Likelihood / risk score (0-100): 85+ critical, 65-84 high, 40-64 medium, below 40 low.
//   Anything that has a severity takes the severity's tone, including its confidence figure.
//   Benign, stopped and "no forecast" are neutral or healthy, never a risk tone.

export type RiskTone = 'critical' | 'high' | 'medium' | 'low' | 'neutral';
export type Tone = RiskTone | 'ok';

export function scoreTone(score: number | null | undefined): RiskTone {
  if (score === null || score === undefined || !Number.isFinite(score)) return 'neutral';
  // Rounded first, so the tone always agrees with the whole number on screen.
  const s = Math.round(score);
  return s >= 85 ? 'critical' : s >= 65 ? 'high' : s >= 40 ? 'medium' : 'low';
}

const SEVERITY_TONE: Record<string, RiskTone> = {
  critical: 'critical', high: 'high', medium: 'medium', low: 'low',
  // Words the notification list uses for the same levels.
  warning: 'medium', info: 'low',
};

export function severityTone(severity: string | null | undefined): RiskTone {
  return SEVERITY_TONE[severity?.toLowerCase() ?? ''] ?? 'neutral';
}

const RANK: Record<RiskTone, number> = { neutral: 0, low: 1, medium: 2, high: 3, critical: 4 };

/** Tone of the most severe item, neutral when there is none. */
export function worstTone(severities: readonly (string | null | undefined)[]): RiskTone {
  return severities.map(severityTone).reduce<RiskTone>((worst, t) => (RANK[t] > RANK[worst] ? t : worst), 'neutral');
}

/** Tone of an attack forecast. `confidence` is 0-1, as the forecaster reports it. */
export function forecastTone(
  forecast: { confidence: number; is_benign: boolean; current_stage: string } | null | undefined,
  running: boolean,
): Tone {
  if (!running || !forecast || forecast.current_stage === 'No Active Session') return 'neutral';
  return forecast.is_benign ? 'ok' : scoreTone(forecast.confidence * 100);
}

/** Readable as text on cards and on the tone's own tint, and as a solid fill under `ON_TONE`. */
export const toneColor = (tone: Tone): string => `var(--risk-${tone})`;
export const toneTint = (tone: Tone): string => `var(--risk-${tone}-bg)`;
export const toneMix = (tone: Tone, percent: number): string => `color-mix(in srgb, ${toneColor(tone)} ${percent}%, transparent)`;
export const ON_TONE = 'var(--risk-on)';
/** The dark-theme --risk-* values as hex, for the WebGL entity graph: it is dark in both themes and cannot read CSS variables. */
export const DARK_TONE: Record<Tone, string> = {
  critical: '#F87171', high: '#FB923C', medium: '#FBBF24', low: '#60A5FA', neutral: '#A3A3A3', ok: '#34D399',
};
