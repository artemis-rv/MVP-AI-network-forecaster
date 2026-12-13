// NEXTRACE AI — One definition of how a host is drawn in every attack graph, its legend and role pills.
// Pure data and SVG path helpers (no React); the React glyphs live in components/ui/EntitySymbol.tsx.
//
// Shape says where a host is, colour says what it is doing; the label always says it in words too.
//   suspicious  red diamond        (any host flagged suspicious, internal ones included)
//   victim      orange circle      with a glow ring, so it stands out
//   compromised orange circle      no glow ring: a host attacked earlier in this incident
//   next        yellow circle      with a dashed ring and a NEXT tag (always yellow, not the forecast tone)
//   afterNext   yellow circle      smaller, faint, hollow, dashed ring and a THEN tag
//   internal    blue circle        own-organisation host with no role
//   external    purple square      outside host with no role (purple, because green means healthy here)
//   unknown     grey circle        the data does not say internal or external
//   group       grey circle/square collapsed address range (square for the external group)

export type SymbolKind = 'suspicious' | 'victim' | 'compromised' | 'next' | 'afterNext' | 'internal' | 'external' | 'unknown' | 'group';
export type SymbolShape = 'diamond' | 'circle' | 'square';

export interface EntitySymbolStyle {
  kind: SymbolKind;
  /** Word shown next to the symbol (legend, captions, pills). */
  label: string;
  shape: SymbolShape;
  /** Identity colour: strokes, fills and links. Chosen to read on the dark graph canvas and on white. */
  color: string;
  /** Opacity of the body fill (the stroke is always solid). */
  fill: number;
  /** Soft glow ring around the body (the victim). */
  halo: boolean;
  /** Dashed ring around the body (predicted hosts). */
  dashedRing: boolean;
  /** Short tag drawn above a predicted host, or null. */
  tag: string | null;
  /** Drawn fainter than the others (a weaker prediction). */
  faint: boolean;
}

export const SYMBOL_COLOR = {
  suspicious: '#EF4444', // red-500
  victim: '#F97316',     // orange-500
  next: '#FACC15',       // yellow-400
  internal: '#3B82F6',   // blue-500
  external: '#A855F7',   // purple-500
  neutral: '#64748B',    // slate-500
} as const;

export const ENTITY_SYMBOLS: Record<SymbolKind, EntitySymbolStyle> = {
  suspicious: { kind: 'suspicious', label: 'Suspicious', shape: 'diamond', color: SYMBOL_COLOR.suspicious, fill: 0.55, halo: false, dashedRing: false, tag: null, faint: false },
  victim:     { kind: 'victim', label: 'Victim', shape: 'circle', color: SYMBOL_COLOR.victim, fill: 0.6, halo: true, dashedRing: false, tag: null, faint: false },
  compromised: { kind: 'compromised', label: 'Compromised earlier', shape: 'circle', color: SYMBOL_COLOR.victim, fill: 0.45, halo: false, dashedRing: false, tag: null, faint: false },
  next:       { kind: 'next', label: 'Next', shape: 'circle', color: SYMBOL_COLOR.next, fill: 0.5, halo: false, dashedRing: true, tag: 'NEXT', faint: false },
  afterNext:  { kind: 'afterNext', label: 'Then (after next)', shape: 'circle', color: SYMBOL_COLOR.next, fill: 0.18, halo: false, dashedRing: true, tag: 'THEN', faint: true },
  internal:   { kind: 'internal', label: 'Internal', shape: 'circle', color: SYMBOL_COLOR.internal, fill: 0.4, halo: false, dashedRing: false, tag: null, faint: false },
  external:   { kind: 'external', label: 'External', shape: 'square', color: SYMBOL_COLOR.external, fill: 0.4, halo: false, dashedRing: false, tag: null, faint: false },
  unknown:    { kind: 'unknown', label: 'Unknown', shape: 'circle', color: SYMBOL_COLOR.neutral, fill: 0.3, halo: false, dashedRing: false, tag: null, faint: false },
  group:      { kind: 'group', label: 'Group of hosts', shape: 'circle', color: SYMBOL_COLOR.neutral, fill: 0.2, halo: false, dashedRing: false, tag: null, faint: false },
};

/** Legend order: roles first, then where a host is. */
export const LEGEND_KINDS: readonly SymbolKind[] = ['suspicious', 'victim', 'compromised', 'next', 'afterNext', 'internal', 'external'];

export type SymbolRole = 'suspicious' | 'attacker' | 'victim' | 'compromised' | 'next' | 'afterNext' | null | undefined;

/**
 * Which symbol a host gets. Precedence: next > after next > victim > suspicious (role or flag) > compromised
 * earlier > where it is. (A host attacked earlier that now attacks others is suspicious.)
 * `scope`: 'internal' / 'external' from the address or the live store; 'unknown' when neither says.
 */
export function symbolKindOf(host: { role?: SymbolRole; flagged?: boolean; scope: 'internal' | 'external' | 'unknown' }): SymbolKind {
  if (host.role === 'next') return 'next';
  if (host.role === 'afterNext') return 'afterNext';
  if (host.role === 'victim') return 'victim';
  if (host.role === 'suspicious' || host.role === 'attacker' || host.flagged) return 'suspicious';
  if (host.role === 'compromised') return 'compromised';
  return host.scope;
}

// ── Theme-aware colours for HTML (cards are light or dark; the graph canvas is always dark) ──

/** Text in the symbol's colour with AA contrast on its tint, in the light and the dark theme. */
export const symbolText = (color: string): string => `color-mix(in srgb, ${color} 45%, var(--text-primary))`;
/** Pale (light theme) or deep (dark theme) background in the symbol's colour. */
export const symbolTint = (color: string, percent = 16): string => `color-mix(in srgb, ${color} ${percent}%, var(--bg-card))`;
/** The symbol's colour at `percent` opacity, for borders and focus rings. */
export const symbolMix = (color: string, percent: number): string => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

// ── SVG geometry ──

/**
 * Path data of a symbol body centred on (cx, cy), sized so the three shapes look equally large for the
 * same `r`: circle radius r, square side 1.7r, diamond half-diagonal 1.3r.
 */
export function symbolPath(shape: SymbolShape, r: number, cx = 0, cy = 0): string {
  const f = (v: number) => Math.round(v * 100) / 100;
  if (shape === 'circle') {
    return `M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
  }
  if (shape === 'square') {
    const h = r * 0.85;
    return `M${f(cx - h)} ${f(cy - h)}H${f(cx + h)}V${f(cy + h)}H${f(cx - h)}Z`;
  }
  const d = r * 1.3;
  return `M${f(cx)} ${f(cy - d)}L${f(cx + d)} ${f(cy)}L${f(cx)} ${f(cy + d)}L${f(cx - d)} ${f(cy)}Z`;
}

/** Distance from the centre to the outside of the body, for placing labels, rings and link ends. */
export function symbolExtent(shape: SymbolShape, r: number): number {
  return shape === 'diamond' ? r * 1.3 : shape === 'square' ? r * 0.85 * Math.SQRT2 : r;
}
