// Forecast confidence: one thin circular progress with a large number and a short label.
// Ring and number take the risk tone of the value.
// The arc only moves when the value changes (no entrance sweep); reduced motion disables it in CSS.

import { scoreTone, toneColor } from '@/lib/riskTone';

const SIZE = 112;
const STROKE = 8;
const R = (SIZE - STROKE) / 2;
const LEN = 2 * Math.PI * R;

export function ForecastGauge({ value, label }: { value: number; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(100, value)));
  const colour = toneColor(scoreTone(pct));
  return (
    <div className="sd-confidence">
      <div className="sd-confidence-ring" role="img" aria-label={`${label}: ${pct}%`}>
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke="var(--sd-border-strong)" strokeWidth={STROKE} />
          <circle className="sd-confidence-value" cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none"
            stroke={colour} strokeWidth={STROKE}
            strokeDasharray={LEN} strokeDashoffset={LEN * (1 - pct / 100)}
            transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`} />
        </svg>
        <span aria-hidden="true" style={{ color: colour }}>{pct}%</span>
      </div>
      <div className="sd-meta">{label}</div>
    </div>
  );
}
