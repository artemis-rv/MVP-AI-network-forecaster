// NEXTRACE AI — Radial (circular) layout for the 2D entity graph. Pure: no React / DOM / Three.js.
// Hosts sit on one ring, ordered by logical group (address prefix) and then by address, with a small
// gap between groups; links are drawn as chords bent toward the centre. Positions are deterministic,
// so live updates only move hosts when the host set changes.

import type { ClusterScope } from './types.ts';

export interface RadialNodeIn {
  id: string;
  clusterId: string;
  /** Address used for ordering inside a group (falls back to id). */
  ip?: string;
}

export interface RadialClusterIn {
  id: string;
  scope: ClusterScope;
  label: string;
}

export interface RadialPoint { angle: number; x: number; y: number }

export interface RadialLayout {
  radius: number;
  points: Map<string, RadialPoint>;
  /** Angular extent of each group on the ring (for its arc), in drawing order. */
  arcs: { clusterId: string; start: number; end: number; count: number }[];
}

const SCOPE_RANK: Record<ClusterScope, number> = { internal: 0, external: 1, unknown: 2 };

/** Sort key for an IPv4 address or prefix ("10.42.85.0/24"), by numeric octets; other strings sort after. */
export function addressKey(s: string): string {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/\d{1,2})?$/.exec(s);
  if (!m) return `~${s}`;
  return m.slice(1).map(o => o.padStart(3, '0')).join('.');
}

/** Group order: internal prefixes (numerically), then external, then unknown. */
export function orderClusters<T extends RadialClusterIn>(clusters: readonly T[]): T[] {
  return [...clusters].sort((a, b) => SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] || (addressKey(a.label) < addressKey(b.label) ? -1 : addressKey(a.label) > addressKey(b.label) ? 1 : 0));
}

/** Ring radius that leaves about `spacing` units of arc per host (labels need room), never below `min`. */
export function ringRadius(count: number, spacing = 16, min = 150): number {
  return Math.max(min, (count * spacing) / (2 * Math.PI));
}

/**
 * Place hosts on the ring. Starts at 12 o'clock and runs clockwise (screen coordinates, y down).
 * Each group boundary takes `gapSlots` empty slots when there is more than one group.
 */
export function radialLayout(nodes: readonly RadialNodeIn[], clusters: readonly RadialClusterIn[], opts: { radius?: number; gapSlots?: number } = {}): RadialLayout {
  const order = orderClusters(clusters);
  const rank = new Map(order.map((c, i) => [c.id, i]));
  const sorted = [...nodes].sort((a, b) =>
    (rank.get(a.clusterId) ?? 1e9) - (rank.get(b.clusterId) ?? 1e9)
    || (addressKey(a.ip ?? a.id) < addressKey(b.ip ?? b.id) ? -1 : addressKey(a.ip ?? a.id) > addressKey(b.ip ?? b.id) ? 1 : 0)
    || (a.id < b.id ? -1 : 1));

  const groups: { clusterId: string; ids: string[] }[] = [];
  for (const n of sorted) {
    const last = groups[groups.length - 1];
    if (last && last.clusterId === n.clusterId) last.ids.push(n.id);
    else groups.push({ clusterId: n.clusterId, ids: [n.id] });
  }

  const gap = groups.length > 1 ? (opts.gapSlots ?? 1) : 0;
  const slots = sorted.length + gap * groups.length;
  const radius = opts.radius ?? ringRadius(slots);
  const step = slots > 0 ? (2 * Math.PI) / slots : 0;
  const points = new Map<string, RadialPoint>();
  const arcs: RadialLayout['arcs'] = [];
  let slot = 0;
  for (const g of groups) {
    const startSlot = slot;
    for (const id of g.ids) {
      const angle = -Math.PI / 2 + slot * step;
      points.set(id, { angle, x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
      slot++;
    }
    arcs.push({ clusterId: g.clusterId, start: -Math.PI / 2 + (startSlot - 0.4) * step, end: -Math.PI / 2 + (slot - 0.6) * step, count: g.ids.length });
    slot += gap;
  }
  return { radius, points, arcs };
}

/**
 * Label placement for a host at `angle`: rotate the text to point outward; on the left half flip it
 * (and anchor at its end) so it never reads upside down.
 */
export function labelOrientation(angle: number): { rotate: number; anchor: 'start' | 'end' } {
  const deg = (angle * 180) / Math.PI;
  return Math.cos(angle) < -1e-9 ? { rotate: deg + 180, anchor: 'end' } : { rotate: deg, anchor: 'start' };
}

/** Chord between two ring points, bent toward the centre (quadratic Bézier), as an SVG path. */
export function chordPath(a: { x: number; y: number }, b: { x: number; y: number }, bend = 0.45): string {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const cx = mx * (1 - bend), cy = my * (1 - bend);
  const f = (n: number) => (Math.round(n * 10) / 10).toString();
  return `M${f(a.x)},${f(a.y)} Q${f(cx)},${f(cy)} ${f(b.x)},${f(b.y)}`;
}

/** Arc along the ring between two angles (clockwise), as an SVG path. */
export function arcPath(radius: number, start: number, end: number): string {
  const sweep = Math.max(0, end - start);
  if (sweep <= 0) return '';
  const p = (a: number) => `${(radius * Math.cos(a)).toFixed(1)},${(radius * Math.sin(a)).toFixed(1)}`;
  return `M${p(start)} A${radius.toFixed(1)},${radius.toFixed(1)} 0 ${sweep > Math.PI ? 1 : 0} 1 ${p(end)}`;
}

/** Node size from its traffic, relative to the busiest host (area ∝ volume). */
export function nodeSize(weight: number, maxWeight: number, min = 3.5, max = 12): number {
  if (!(maxWeight > 0) || !(weight > 0)) return min;
  return min + (max - min) * Math.sqrt(Math.min(1, weight / maxWeight));
}
