// NEXTRACE AI — Entity graph palette. Entity kind sets the body colour; threat sets a separate halo.

import type { EdgeKind, EntityKind, ThreatLevel } from './types.ts';
import { SYMBOL_COLOR } from '../../../lib/entitySymbols.ts';

export const CANVAS_BG = '#0A0A0A';

export const KIND_COLOR: Record<EntityKind | 'cluster', string> = {
  workstation:    '#22d3ee', // cyan
  server:         '#818cf8', // indigo
  infrastructure: '#2dd4bf', // teal
  external:       '#a78bfa', // violet
  unknown:        '#a3a3a3', // slate
  cluster:        '#757575',
};

export const KIND_LABEL: Record<EntityKind | 'cluster', string> = {
  workstation: 'Workstation',
  server: 'Server',
  infrastructure: 'Router / gateway',
  external: 'External host',
  unknown: 'Unknown',
  cluster: 'Group (collapsed)',
};

export const THREAT_COLOR: Record<Exclude<ThreatLevel, 'none'>, string> = {
  suspicious: '#f59e0b', // amber
  high:       '#ef4444', // red
};

export const THREAT_LABEL: Record<ThreatLevel, string> = {
  none: 'No finding',
  suspicious: 'Suspicious activity',
  high: 'High-risk finding',
};

export const EDGE_COLOR: Record<EdgeKind, string> & { suspicious: string; attack: string; dim: string; highlight: string; stale: string } = {
  observed:   '#757575',
  suspicious: '#f59e0b',
  attack:     '#ef4444', // suspicious ↔ victim (same red as the 2D graph's attack path)
  inferred:   '#38bdf8',
  predicted:  SYMBOL_COLOR.next, // = ROLE_STYLE.next.color
  mitigated:  '#34d399',
  dim:        '#212121',
  stale:      '#363636',
  highlight:  '#e5e5e5',
};

export const EDGE_LABEL: Record<EdgeKind, string> = {
  observed:  'Observed traffic',
  inferred:  'Inferred relationship',
  predicted: 'Predicted progression',
  mitigated: 'Verified mitigation',
};

/** Forecast roles — the shared symbol colours (lib/entitySymbols.ts), as used by ROLE_STYLE. */
export const ROLE_COLOR = { suspicious: SYMBOL_COLOR.suspicious, victim: SYMBOL_COLOR.victim, next: SYMBOL_COLOR.next } as const;
export const ROLE_LABEL = { suspicious: 'Suspicious', victim: 'Victim', next: 'Next' } as const;

/** Logical-group zones (address-prefix grouping — not verified subnets). */
export const ZONE_COLOR: Record<'internal' | 'external' | 'unknown', string> = {
  internal: '#38bdf8',
  external: '#a78bfa',
  unknown:  '#a3a3a3',
};

/**
 * Per-group colours for the radial view (one hue per logical group). Red / orange / amber / yellow are
 * left out on purpose: those mean forecast roles and findings everywhere else in the graph.
 */
export const GROUP_PALETTE = ['#0ea5e9', '#10b981', '#ec4899', '#6366f1', '#14b8a6', '#84cc16', '#06b6d4', '#d946ef', '#3b82f6', '#22c55e'] as const;
export const GROUP_SCOPE_COLOR = { external: '#8b5cf6', unknown: '#a3a3a3' } as const;

/** Colour of the i-th internal group in ring order, or the fixed external / unknown colour. */
export function groupColor(scope: 'internal' | 'external' | 'unknown', internalIndex: number): string {
  if (scope !== 'internal') return GROUP_SCOPE_COLOR[scope];
  return GROUP_PALETTE[((internalIndex % GROUP_PALETTE.length) + GROUP_PALETTE.length) % GROUP_PALETTE.length];
}
