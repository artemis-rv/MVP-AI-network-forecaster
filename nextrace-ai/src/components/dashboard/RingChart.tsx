// Concentric ring chart (multi-ring progress). Dependency-free SVG. data[0] is the OUTERMOST ring.
// Each ring fills value / maxValue of a full circle from 12 o'clock, clockwise. No entrance
// animation; arcs ease briefly when a value changes (disabled with prefers-reduced-motion).
// Hover dims the other rings and shows the hovered ring in the centre; hoveredIndex /
// onHoverChange let a legend share the hover.

export interface RingData { key: string; label: string; value: number; maxValue: number; color: string }

interface RingChartProps {
  data: RingData[];
  size?: number;                       // rendered px
  strokeWidth?: number;
  ringGap?: number;
  baseInnerRadius?: number;
  centerLabel: string;                 // label under the total when nothing is hovered
  centerValue: number;
  hoveredIndex: number | null;
  onHoverChange: (i: number | null) => void;
  onRingClick?: (d: RingData) => void;
}

export function RingChart({
  data, size = 136, strokeWidth = 8, ringGap = 4, baseInnerRadius = 30,
  centerLabel, centerValue, hoveredIndex, onHoverChange, onRingClick,
}: RingChartProps) {
  const n = data.length;
  const outer = baseInnerRadius + n * strokeWidth + (n - 1) * ringGap;
  const box = (outer + 2) * 2;
  const c = box / 2;
  const hovered = hoveredIndex != null ? data[hoveredIndex] : null;

  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }} onMouseLeave={() => onHoverChange(null)}>
      <svg viewBox={`0 0 ${box} ${box}`} width={size} height={size} role="img"
        aria-label={`${centerLabel}: ${centerValue}. ${data.map(d => `${d.label} ${d.value}`).join(', ')}`}>
        {data.map((d, i) => {
          // data[0] outermost
          const r = outer - strokeWidth / 2 - i * (strokeWidth + ringGap);
          const len = 2 * Math.PI * r;
          const f = d.maxValue > 0 ? Math.min(1, d.value / d.maxValue) : 0;
          const dim = hoveredIndex != null && hoveredIndex !== i;
          return (
            <g key={d.key}
              style={{ cursor: d.value && onRingClick ? 'pointer' : 'default', opacity: dim ? 0.3 : 1 }}
              onMouseEnter={() => onHoverChange(i)}
              onClick={e => { if (d.value && onRingClick) { e.stopPropagation(); onRingClick(d); } }}
            >
              <circle cx={c} cy={c} r={r} fill="none" stroke="var(--sd-border-strong)" strokeWidth={strokeWidth} />
              {f > 0 && (
                <circle className="sd-ring-arc" cx={c} cy={c} r={r} fill="none" stroke={d.color} strokeWidth={strokeWidth}
                  strokeDasharray={`${f * len} ${len}`}
                  transform={`rotate(-90 ${c} ${c})`} />
              )}
              {/* wide invisible hit area so thin rings are easy to hover */}
              <circle cx={c} cy={c} r={r} fill="none" stroke="transparent" strokeWidth={strokeWidth + ringGap} />
            </g>
          );
        })}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
        <span className="sd-num" style={{ fontSize: 28, fontWeight: 600, lineHeight: 1 }}>
          {hovered ? hovered.value : centerValue}
        </span>
        <span style={{ fontSize: 11.5, fontWeight: 550, color: 'var(--sd-text-secondary)', marginTop: 2 }}>
          {hovered ? hovered.label : centerLabel}
        </span>
      </div>
    </div>
  );
}
