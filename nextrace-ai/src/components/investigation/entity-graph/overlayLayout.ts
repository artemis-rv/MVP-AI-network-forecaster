// NEXTRACE AI — Pure layout helpers for the 3D graph's text overlay: label decluttering in screen
// space, logical-group zone bounds, and label text. No Three.js / DOM, so Node tests import it directly.

export interface LabelBox {
  id: string;
  /** Screen-space top-left and size, in CSS pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Higher wins when two labels overlap. */
  priority: number;
  /** Fallback top-left positions tried, in order, when (x, y) is taken. */
  alternatives?: readonly { x: number; y: number }[];
}

type Rect = { x: number; y: number; w: number; h: number };

/**
 * Greedy declutter: place labels in priority order at their first free position (preferred, then the
 * alternatives); a label with no free position — overlapping a placed label, a reserved UI area or
 * the viewport edge — is hidden. Returns visible ids → index of the chosen position (0 = preferred).
 */
export function declutter(
  boxes: readonly LabelBox[],
  viewport: { w: number; h: number },
  gap = 3,
  /** Screen areas covered by UI (toolbar, panels): labels never go under them. */
  reserved: readonly Rect[] = [],
): Map<string, number> {
  const sorted = [...boxes].sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1));
  const placed: Rect[] = [...reserved];
  const chosen = new Map<string, number>();
  const fits = (r: Rect) => {
    if (r.x < 0 || r.y < 0 || r.x + r.w > viewport.w || r.y + r.h > viewport.h) return false;
    for (const p of placed) {
      if (r.x < p.x + p.w + gap && r.x + r.w + gap > p.x && r.y < p.y + p.h + gap && r.y + r.h + gap > p.y) return false;
    }
    return true;
  };
  for (const b of sorted) {
    const options = [{ x: b.x, y: b.y }, ...(b.alternatives ?? [])];
    for (let i = 0; i < options.length; i++) {
      const r = { x: options[i].x, y: options[i].y, w: b.w, h: b.h };
      if (!fits(r)) continue;
      placed.push(r);
      chosen.set(b.id, i);
      break;
    }
  }
  return chosen;
}

export interface Vec3 { x: number; y: number; z: number }

/** Centre and radius enclosing a group's member positions (centroid + furthest member + padding). */
export function zoneBounds(points: readonly Vec3[], padding = 12, minRadius = 16): { center: Vec3; radius: number } | null {
  const pts = points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
  if (pts.length === 0) return null;
  const c = { x: 0, y: 0, z: 0 };
  for (const p of pts) { c.x += p.x; c.y += p.y; c.z += p.z; }
  c.x /= pts.length; c.y /= pts.length; c.z /= pts.length;
  let r = 0;
  for (const p of pts) r = Math.max(r, Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z));
  return { center: c, radius: Math.max(minRadius, r + padding) };
}

export interface NodeLabelFacts {
  selected: boolean;
  hovered: boolean;
  role: 'suspicious' | 'victim' | 'next' | null;
  threat: 'none' | 'suspicious' | 'high';
  isCluster: boolean;
  inFocus: boolean;        // selected/hovered node or one of its neighbours
  dimmed: boolean;         // something else is focused
  packets: number;         // traffic touching the node (tie-breaker)
}

/** Which labels win when space is short: the focus first, then forecast roles, findings, groups, traffic. */
export function nodeLabelPriority(f: NodeLabelFacts): number {
  let p = Math.min(99, Math.log10(1 + Math.max(0, f.packets)) * 12);
  if (f.isCluster) p += 400;
  if (f.threat === 'high') p += 520; else if (f.threat === 'suspicious') p += 480;
  if (f.role) p += 800;
  if (f.inFocus) p += 600;
  if (f.hovered) p += 2000;
  if (f.selected) p += 3000;
  if (f.dimmed) p -= 700;
  return p;
}

/** Compact counts for edge labels: 950, 5.9k, 1.2M. */
export function compactCount(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n < 1000) return String(Math.round(n));
  if (n < 1e6) return `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}

/** "TCP · 5.9k pkts"; at most two protocols, then "+n". Protocol names are already sanitised by the adapter. */
export function edgeLabelText(protocols: readonly string[], packets: number): string {
  const uniq = [...new Set(protocols.filter(Boolean))];
  const proto = uniq.length === 0 ? 'traffic' : uniq.length <= 2 ? uniq.join('/') : `${uniq.slice(0, 2).join('/')} +${uniq.length - 2}`;
  return `${proto} · ${compactCount(packets)} ${packets === 1 ? 'pkt' : 'pkts'}`;
}

/**
 * Attack path, as the 2D graph draws it: traffic between the forecast's suspicious host and its victim
 * (either direction). Only real observed links between those two hosts qualify.
 */
export function isAttackPath(srcRole: NodeLabelFacts['role'], dstRole: NodeLabelFacts['role']): boolean {
  return (srcRole === 'suspicious' && dstRole === 'victim') || (srcRole === 'victim' && dstRole === 'suspicious');
}

/** Bounding sphere of several spheres (node bodies, zones): used to frame the whole graph. */
export function enclosingSphere(spheres: readonly { center: Vec3; radius: number }[]): { center: Vec3; radius: number } | null {
  if (spheres.length === 0) return null;
  const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const { center: c, radius: r } of spheres) {
    min.x = Math.min(min.x, c.x - r); min.y = Math.min(min.y, c.y - r); min.z = Math.min(min.z, c.z - r);
    max.x = Math.max(max.x, c.x + r); max.y = Math.max(max.y, c.y + r); max.z = Math.max(max.z, c.z + r);
  }
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  let radius = 0;
  for (const { center: c, radius: r } of spheres) radius = Math.max(radius, Math.hypot(c.x - center.x, c.y - center.y, c.z - center.z) + r);
  return { center, radius: Math.max(radius, 1) };
}

/**
 * Tight framing in camera space. `items` are spheres already expressed in the camera's basis
 * (x right, y up, z toward the camera) relative to a pivot. Returns the screen-centre shift (cx, cy)
 * and the camera distance from the shifted pivot at which every sphere is inside the view.
 */
export function fitInView(
  items: readonly { x: number; y: number; z: number; r: number }[],
  tanHalfH: number,
  tanHalfV: number,
  margin = 1.05,
): { cx: number; cy: number; d: number } | null {
  if (items.length === 0 || tanHalfH <= 0 || tanHalfV <= 0) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x - it.r); maxX = Math.max(maxX, it.x + it.r);
    minY = Math.min(minY, it.y - it.r); maxY = Math.max(maxY, it.y + it.r);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  let d = 0;
  for (const it of items) {
    const need = Math.max((Math.abs(it.x - cx) + it.r) / tanHalfH, (Math.abs(it.y - cy) + it.r) / tanHalfV);
    d = Math.max(d, it.z + need * margin);
  }
  return { cx, cy, d: Math.max(d, 30) };
}
