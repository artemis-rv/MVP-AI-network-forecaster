// NEXTRACE AI — Layout of the decision graph. Pure and deterministic; runs once per change and is then
// frozen (no continuous physics). Units are screen pixels at zoom 1, origin at the centre, y up.
//
// "force"  — a small constrained force layout: the attack path is pinned left → right through the
//            centre, external hosts stay in their own zone, other hosts relax around the path and are
//            kept off it. Hosts already placed do not move when new ones arrive.
// "radial" — the current host in the middle, its attack path on the horizontal, others on two rings.

import { nodeRadius, type DecisionGraph, type DecisionNode } from './decision.ts';

export interface Point { x: number; y: number; z: number }

export interface LayoutOptions {
  width: number;
  height: number;
  mode: 'force' | 'radial' | '3d';
  previous?: ReadonlyMap<string, Point>;
}

/** Space a node and its two label lines need. */
export const FOOT_W = 108;
const footH = (n: DecisionNode) => 2 * nodeRadius(n) + 36;

const MARGIN = { x: 66, top: 62, bottom: 112 } as const; // bottom leaves room for the graph controls
const CORRIDOR = 54; // half-height kept free around the attack path
const NEXT_LIFT = 96; // an external predicted host sits this far above the path, clear of the attacker
const AFTER_GAP = 120; // least horizontal room between the next host and the one after it on the path
const RINGS = [0.56, 0.82, 1] as const; // radial view
const ARC = { from: Math.PI * 0.14, to: Math.PI * 0.86 } as const; // above and below the radial attack path

export function frame(width: number, height: number) {
  const w = Math.max(width, 420), h = Math.max(height, 340);
  const minX = -w / 2 + MARGIN.x, maxX = w / 2 - MARGIN.x;
  const minY = -h / 2 + MARGIN.bottom, maxY = h / 2 - MARGIN.top;
  return { w, h, minX, maxX, minY, maxY, cy: (minY + maxY) / 2 };
}

/** Right edge of the external zone and left edge of the internal one (only when both exist). */
export function zoneSplit(nodes: readonly DecisionNode[], width: number) {
  if (!nodes.some(n => n.external) || !nodes.some(n => !n.external)) return null;
  const w = Math.max(width, 420);
  return { externalMax: -w * 0.29, divider: -w * 0.245, internalMin: -w * 0.2 };
}

/** How many nodes the external column can hold at this canvas height. */
export function externalCapacity(height: number): number {
  const f = frame(0, height);
  return clamp(1 + 2 * Math.floor((f.maxY - f.minY) / 2 / 63), 3, 5);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Fixed places of the attacker, the victim, the predicted next host and the one after it. */
function anchors(g: DecisionGraph, width: number, height: number): Map<string, Point> {
  const f = frame(width, height);
  const split = zoneSplit(g.nodes, width);
  const byId = new Map(g.nodes.map(n => [n.id, n]));
  const attacker = g.attackerId ? byId.get(g.attackerId) : undefined;
  const victim = g.currentId && g.currentId !== g.attackerId ? byId.get(g.currentId) : undefined;
  const next = g.nextId ? byId.get(g.nextId) : undefined;
  const after = next && g.afterNextId ? byId.get(g.afterNextId) : undefined;

  const out = new Map<string, Point>();
  const at = (n: DecisionNode, x: number) => out.set(n.id, { x: clamp(x, f.minX, f.maxX), y: f.cy, z: 0 });
  const attackerInside = !!attacker && !attacker.external && !!split;
  // A second predicted hop needs room on the right: the path starts further left.
  const victimX = victim?.external && split ? split.externalMax
    : f.w * (attackerInside ? 0.04 : after ? -0.14 : next ? -0.06 : 0.02);
  if (victim) at(victim, victimX);
  const nextX = victimX + Math.max(150, f.w * 0.22);
  if (next?.external && split) {
    out.set(next.id, { x: (f.minX + split.externalMax) / 2, y: clamp(f.cy + NEXT_LIFT, f.minY, f.maxY), z: 0 });
  } else if (next) {
    at(next, nextX);
  }
  if (after) {
    // Further along the path; lifted above it when the canvas is too narrow to keep it in line.
    const from = next?.external && split ? victimX : Math.min(nextX, f.maxX);
    const x = Math.min(f.maxX, from + Math.max(AFTER_GAP + 10, f.w * 0.18));
    out.set(after.id, x - from >= AFTER_GAP
      ? { x, y: f.cy, z: 0 }
      : { x: Math.min(f.maxX, from + FOOT_W * 0.6), y: clamp(f.cy + 92, f.minY, f.maxY), z: 0 });
  }
  if (attacker) {
    const x = !victim ? -f.w * 0.12
      : attacker.external && split ? Math.min((f.minX + split.externalMax) / 2, victimX - 150)
        : split ? Math.max(split.internalMin, victimX - Math.max(140, f.w * 0.2))
          : victimX - Math.max(150, f.w * 0.23);
    at(attacker, x);
  }
  return out;
}

export function layoutGraph(g: DecisionGraph, opts: LayoutOptions): Map<string, Point> {
  return opts.mode === 'radial' ? radial(g, opts) : force(g, opts);
}

function force(g: DecisionGraph, { width, height, previous, mode }: LayoutOptions): Map<string, Point> {
  const f = frame(width, height);
  const split = zoneSplit(g.nodes, width);
  const pinned = anchors(g, width, height);
  const boundsOf = (n: DecisionNode) => ({
    lo: split && !n.external ? split.internalMin : f.minX,
    hi: split && n.external ? split.externalMax : f.maxX,
  });
  const xs = [...pinned.values()].filter(p => p.y === f.cy).map(p => p.x);
  const corridor = xs.length > 1 ? { from: Math.min(...xs), to: Math.max(...xs) } : null;
  const inCorridor = (p: Point) => !!corridor && p.x > corridor.from - 20 && p.x < corridor.to + 20 && Math.abs(p.y - f.cy) < CORRIDOR;

  const pos = new Map<string, Point>(pinned);
  const moving: DecisionNode[] = [];
  const free = g.nodes.filter(n => !pinned.has(n.id));
  // Only the fixed places can evict a host. Testing hosts against each other would move them whenever
  // the relaxation had left two of them close. The box is tighter than the one the relaxation separates,
  // so a host it could not fully clear of a fixed place is not thrown out on the next update either.
  const overlapsAnchor = (n: DecisionNode, p: Point) => g.nodes.some(o => {
    if (o.id === n.id) return false;
    const q = pinned.get(o.id);
    return !!q && Math.abs(p.x - q.x) < FOOT_W * 0.8 && Math.abs(p.y - q.y) < (footH(n) + footH(o)) / 2 * 0.8;
  });

  // Hosts keep their place unless it is no longer usable.
  for (const n of free) {
    const p = previous?.get(n.id);
    if (!p) continue;
    const b = boundsOf(n);
    if (p.x >= b.lo - 1 && p.x <= b.hi + 1 && p.y >= f.minY - 1 && p.y <= f.maxY + 1 && !inCorridor(p) && !overlapsAnchor(n, p)) {
      pos.set(n.id, p);
    }
  }
  const depth = (n: DecisionNode) => (mode === '3d' ? (hash(n.id + 'z') - 0.5) * f.h * 0.7 : 0);
  // The external zone is too narrow to relax in: stack its hosts outwards from the path, in free places.
  if (split) {
    const x = (f.minX + split.externalMax) / 2;
    for (const n of free.filter(m => m.external && !pos.has(m.id))) {
      const clearance = (y: number) => Math.min(...g.nodes.map(o => {
        const q = pos.get(o.id);
        return q && Math.abs(q.x - x) < FOOT_W ? Math.abs(q.y - y) - (footH(n) + footH(o)) / 2 : Infinity;
      }));
      let best = f.cy, room = -Infinity;
      for (let off = 0; off <= f.maxY - f.minY && room < 0; off += 3) {
        for (const y of [f.cy + off, f.cy - off]) {
          if (y < f.minY || y > f.maxY || inCorridor({ x, y, z: 0 }) || room >= 0) continue;
          const c = clearance(y);
          if (c > room) { best = y; room = c; }
        }
      }
      pos.set(n.id, { x, y: best, z: depth(n) });
    }
  }
  // Others start on a deterministic spot above or below the path.
  free.filter(n => !pos.has(n.id)).forEach((n, i) => {
    const b = boundsOf(n);
    const side = i % 2 === 0 ? 1 : -1;
    const x = b.lo + (b.hi - b.lo) * ((hash(n.id) * 0.3 + (i * 0.618) % 1 * 0.7) % 1);
    const y = f.cy + side * (CORRIDOR + 24 + hash(n.id + 'y') * Math.max(0, (f.maxY - f.minY) / 2 - CORRIDOR - 24));
    pos.set(n.id, { x, y, z: depth(n) });
    moving.push(n);
  });

  const links = g.links.filter(l => pos.has(l.source) && pos.has(l.target));
  const ITERATIONS = 260;
  for (let it = 0; it < ITERATIONS; it++) {
    // Springs for the first part only; the rest just separates.
    if (it < 160) {
      const pull = new Map<string, { x: number; y: number }>();
      for (const l of links) {
        const a = pos.get(l.source)!, b = pos.get(l.target)!;
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const k = (d - 170) / d * 0.012;
        for (const [id, sign] of [[l.source, 1], [l.target, -1]] as const) {
          const v = pull.get(id) ?? { x: 0, y: 0 };
          v.x += (b.x - a.x) * k * sign; v.y += (b.y - a.y) * k * sign;
          pull.set(id, v);
        }
      }
      for (const n of moving) {
        const p = pos.get(n.id)!, v = pull.get(n.id);
        if (v) pos.set(n.id, { ...p, x: p.x + v.x, y: p.y + v.y });
      }
    }
    for (const n of moving) {
      let { x, y } = pos.get(n.id)!;
      const z = pos.get(n.id)!.z;
      for (const o of g.nodes) {
        if (o.id === n.id) continue;
        const q = pos.get(o.id);
        if (!q) continue;
        const dx = x - q.x, dy = y - q.y;
        const ox = FOOT_W - Math.abs(dx), oy = (footH(n) + footH(o)) / 2 - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        // Push apart along the axis that needs the smaller move.
        const share = moving.includes(o) ? 0.5 : 1;
        if (ox / FOOT_W < oy / footH(n)) x += (dx || (hash(n.id) - 0.5)) > 0 ? ox * share * 0.6 : -ox * share * 0.6;
        else y += (dy || (hash(n.id) - 0.5)) > 0 ? oy * share * 0.6 : -oy * share * 0.6;
      }
      if (inCorridor({ x, y, z })) y = f.cy + (y >= f.cy ? CORRIDOR : -CORRIDOR);
      const b = boundsOf(n);
      pos.set(n.id, { x: clamp(x, b.lo, b.hi), y: clamp(y, f.minY, f.maxY), z });
    }
  }
  return pos;
}

function radial(g: DecisionGraph, { width, height, previous }: LayoutOptions): Map<string, Point> {
  const f = frame(width, height);
  const out = new Map<string, Point>();
  if (!g.nodes.length) return out;
  const centre = g.nodes.find(n => n.id === g.currentId)
    ?? [...g.nodes].sort((a, b) => b.packets - a.packets || a.id.localeCompare(b.id))[0];
  const rx = (f.maxX - f.minX) / 2, ry = (f.maxY - f.minY) / 2;
  const put = (id: string, ring: number, angle: number) =>
    out.set(id, { x: Math.cos(angle) * rx * ring, y: f.cy + Math.sin(angle) * ry * ring, z: 0 });

  out.set(centre.id, { x: 0, y: f.cy, z: 0 });
  // On a narrow canvas the path hosts move outwards, so the predicted beam keeps a visible length.
  // (never beyond the real canvas: frame() assumes at least 420px, so half the true width caps it)
  const reach = (ring: number) => Math.min(1, Math.max(ring, Math.min(150, width / 2 - 58) / rx));
  if (g.nextId && g.nextId !== centre.id) put(g.nextId, reach(0.62), 0);
  // The host after next continues the beam outwards; on a narrow canvas it moves up off the line.
  if (g.afterNextId && g.afterNextId !== centre.id && !out.has(g.afterNextId)) {
    put(g.afterNextId, 1, g.nextId && reach(0.62) < 0.88 ? 0 : 0.62);
  }
  if (g.attackerId && g.attackerId !== centre.id) put(g.attackerId, reach(0.66), Math.PI);

  const linked = new Set<string>();
  for (const l of g.links) {
    if (l.source === centre.id) linked.add(l.target);
    if (l.target === centre.id) linked.add(l.source);
  }
  const rest = g.nodes.filter(n => !out.has(n.id))
    .sort((a, b) => Number(b.external) - Number(a.external) || a.ip.localeCompare(b.ip, undefined, { numeric: true }));
  // Two arcs (top and bottom) that leave the horizontal attack path free.
  const spread = (list: DecisionNode[], ring: number) => {
    const top = list.filter((_, i) => i % 2 === 0), bottom = list.filter((_, i) => i % 2 === 1);
    const arc = (items: DecisionNode[], sign: number) => items.forEach((n, i) => {
      const t = (i + 0.5) / items.length; // 0 = left, 1 = right
      put(n.id, ring, sign * (ARC.to - t * (ARC.to - ARC.from)));
    });
    arc(top, 1); arc(bottom, -1);
  };
  const inner = rest.filter(n => linked.has(n.id) && !n.external);

  // Hosts already on an arc keep their angle and ring.
  const kept: { angle: number; ring: number }[] = [];
  for (const n of rest) {
    const p = previous?.get(n.id);
    if (!p) continue;
    const ux = p.x / rx, uy = (p.y - f.cy) / ry;
    const angle = Math.atan2(uy, ux), was = Math.hypot(ux, uy);
    if (was < 0.3 || Math.abs(angle) < ARC.from - 0.02 || Math.abs(angle) > ARC.to + 0.02) continue;
    const ring = RINGS.reduce((a, b) => (Math.abs(b - was) < Math.abs(a - was) ? b : a));
    if (Math.abs(ring - was) < 1e-6) out.set(n.id, p); else put(n.id, ring, angle);
    kept.push({ angle, ring });
  }
  if (kept.length) {
    // A new host takes the widest free stretch of its ring, so nothing already placed moves.
    const uses = (ring: number) => kept.filter(k => k.ring === ring).length;
    const common = [...RINGS].sort((a, b) => uses(b) - uses(a) || b - a)[0];
    for (const n of rest.filter(m => !out.has(m.id))) {
      const ring = inner.includes(n) && uses(RINGS[0]) ? RINGS[0] : common;
      let best = { angle: Math.PI / 2, room: -1 };
      for (const sign of [1, -1]) {
        const taken = kept.filter(k => k.ring === ring && Math.sign(k.angle) === sign).map(k => Math.abs(k.angle)).sort((a, b) => a - b);
        const candidates = taken.length
          ? [
            { at: ARC.from, room: taken[0] - ARC.from },
            ...taken.slice(1).map((t, i) => ({ at: (t + taken[i]) / 2, room: (t - taken[i]) / 2 })),
            { at: ARC.to, room: ARC.to - taken[taken.length - 1] },
          ]
          : [{ at: Math.PI / 2, room: ARC.to - ARC.from }];
        for (const c of candidates) if (c.room > best.room) best = { angle: sign * c.at, room: c.room };
      }
      put(n.id, ring, best.angle);
      kept.push({ angle: best.angle, ring });
    }
    return out;
  }

  const useTwo = rest.length > 7 && inner.length > 0 && inner.length <= 6;
  if (useTwo) {
    spread(inner, 0.56);
    spread(rest.filter(n => !inner.includes(n)), 1);
  } else {
    spread(rest, rest.length > 7 ? 1 : 0.82);
  }
  return out;
}
