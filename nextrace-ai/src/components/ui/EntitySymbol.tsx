// NEXTRACE AI — SVG glyphs for the shared host symbols (lib/entitySymbols.ts): one place that draws
// a suspicious diamond, a victim circle with its glow, a predicted host with its dashed ring, and so on.
// Used by the attack-prediction graph's legend and role pills; any SVG graph can draw its nodes with it.

import type { CSSProperties } from 'react';
import {
  ENTITY_SYMBOLS, LEGEND_KINDS, symbolExtent, symbolPath, symbolText,
  type SymbolKind, type SymbolShape,
} from '@/lib/entitySymbols';

export interface EntitySymbolGlyphProps {
  kind: SymbolKind;
  /** Body size: circle radius (the square and the diamond are sized to look as large). */
  r: number;
  x?: number;
  y?: number;
  /** Override the kind's shape, e.g. 'square' for a collapsed group of external hosts. */
  shape?: SymbolShape;
  /** Opacity of the whole glyph (dimming). Faint kinds are drawn fainter on top of this. */
  opacity?: number;
  /** Draw a white selection ring. */
  selected?: boolean;
  /** Draw the NEXT / THEN tag above predicted hosts. */
  showTag?: boolean;
  /** Colour behind the glyph, used for the tag text and the hollow fill. Default: the dark graph canvas. */
  background?: string;
  /**
   * Outline colour of the body and rings (CSS, may use var()). Default: the symbol colour. Icons on
   * theme cards pass a theme-aware darker shade so yellow and orange keep 3:1 contrast on white.
   */
  stroke?: string;
}

/** One host symbol as an SVG <g>, centred on (x, y). */
export function EntitySymbolGlyph({ kind, r, x = 0, y = 0, shape, opacity = 1, selected, showTag, background = '#0C0C0C', stroke }: EntitySymbolGlyphProps) {
  const s = ENTITY_SYMBOLS[kind];
  const line = { stroke: stroke ?? s.color };
  const body = shape ?? s.shape;
  const extent = symbolExtent(body, r);
  const alpha = opacity * (s.faint ? 0.75 : 1);
  return (
    <g transform={`translate(${x} ${y})`} opacity={alpha}>
      {s.halo && (
        <>
          <circle r={extent * 1.75} fill={s.color} opacity={0.18} />
          <circle r={extent * 1.38} fill="none" style={line} strokeWidth={Math.max(1, r * 0.16)} opacity={0.85} />
        </>
      )}
      {s.dashedRing && (
        <circle r={extent * 1.42} fill="none" style={line} strokeWidth={Math.max(1, r * (s.faint ? 0.1 : 0.15))}
          strokeDasharray={`${Math.max(1.5, r * 0.32)} ${Math.max(1.2, r * 0.24)}`} />
      )}
      {selected && <circle r={extent * 1.62} fill="none" stroke="#E5E5E5" strokeWidth={Math.max(1, r * 0.12)} />}
      <path d={symbolPath(body, r)} style={{ fill: background }} />
      <path d={symbolPath(body, r)} fill={s.color} fillOpacity={s.fill} style={line}
        strokeWidth={Math.max(1, r * 0.18)} strokeDasharray={s.faint ? `${r * 0.5} ${r * 0.3}` : undefined} strokeLinejoin="round" />
      {showTag && s.tag && (
        <g transform={`translate(0 ${-(extent * 1.42 + r * 0.9)})`}>
          <rect x={-r * 1.5} y={-r * 0.55} width={r * 3} height={r * 1.1} rx={r * 0.55} fill={s.color} opacity={s.faint ? 0.8 : 1} />
          <text textAnchor="middle" dominantBaseline="central" fontSize={r * 0.7} fontWeight={800}
            style={{ fill: background, fontFamily: 'var(--font-mono, monospace)', letterSpacing: '0.04em' }}>{s.tag}</text>
        </g>
      )}
    </g>
  );
}

/**
 * Outline for a symbol drawn on a theme card: the symbol colour mixed with the theme's text colour, so it
 * is darker on light cards (yellow and orange alone are under 3:1 on white) and lighter on dark ones.
 */
const cardStroke = (color: string) => symbolText(color);

/** A small inline icon of a host symbol, for legends, pills and lists. Decorative unless `title` is given. */
export function EntitySymbolIcon({ kind, size = 14, title, style }: { kind: SymbolKind; size?: number; title?: string; style?: CSSProperties }) {
  const s = ENTITY_SYMBOLS[kind];
  // Room for the halo / dashed ring around a body of radius 5 in a 22-unit box.
  return (
    <svg width={size} height={size} viewBox="-11 -11 22 22" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true}
      style={{ flexShrink: 0, overflow: 'visible', ...style }}>
      {title && <title>{title}</title>}
      <EntitySymbolGlyph kind={kind} r={s.halo || s.dashedRing ? 5 : 6.5} background="var(--bg-card, #0C0C0C)" stroke={cardStroke(s.color)} />
    </svg>
  );
}

/**
 * Legend of the host symbols. `onDark`: drawn over the dark graph canvas (fixed light text); otherwise
 * the text follows the page theme.
 */
export function EntitySymbolLegend({ kinds = LEGEND_KINDS, onDark = false, style }: { kinds?: readonly SymbolKind[]; onDark?: boolean; style?: CSSProperties }) {
  return (
    <ul aria-label="Legend" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: '4px 12px', ...style }}>
      {kinds.map(k => (
        <li key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 600, color: onDark ? '#D4D4D4' : 'var(--text-secondary)' }}>
          <svg width={16} height={16} viewBox="-11 -11 22 22" aria-hidden style={{ flexShrink: 0, overflow: 'visible' }}>
            <EntitySymbolGlyph kind={k} r={ENTITY_SYMBOLS[k].halo || ENTITY_SYMBOLS[k].dashedRing ? 5 : 6.5} background={onDark ? '#0C0C0C' : 'var(--bg-card, #0C0C0C)'}
              stroke={onDark ? undefined : cardStroke(ENTITY_SYMBOLS[k].color)} />
          </svg>
          {ENTITY_SYMBOLS[k].label}
        </li>
      ))}
    </ul>
  );
}
