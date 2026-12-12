// NEXTRACE AI — Entity graph edge styling and animation.
// Observed traffic: solid, width from packet count (log scale); amber when suspicious; red on the
// forecast's attack path (suspicious ↔ victim), with flowing particles in the traffic direction.
// Predicted progression (victim → next): dashed yellow tube with an arrowhead.
// Inferred / verified mitigation: their own colours, drawn only when that overlay data exists.

import * as THREE from 'three';
import type { RenderLink } from './clusters.ts';
import { EDGE_COLOR } from './palette.ts';

export const endpointId = (end: RenderLink['source']) => (typeof end === 'string' ? end : end.id);

export interface EdgeEmphasis {
  /** Links in focus (selection / hover neighbourhood), or null when nothing is focused. */
  highlighted: ReadonlySet<string> | null;
  /** Observed links on the forecast's attack path. */
  attack: ReadonlySet<string>;
}

/** Thin lines throughout; the attack path is only slightly heavier so it reads by colour first. */
export function linkWidth(l: RenderLink, attack: ReadonlySet<string>): number {
  if (l.kind !== 'observed') return 0.6;
  return attack.has(l.id) ? 1.1 : 0.4;
}

export function linkColor(l: RenderLink, e: EdgeEmphasis): string {
  if (e.highlighted && !e.highlighted.has(l.id)) return EDGE_COLOR.dim;
  if (l.kind !== 'observed') return EDGE_COLOR[l.kind];
  // Only the forecast path is coloured (attacker → victim red, victim → next yellow); other traffic is neutral.
  if (e.attack.has(l.id)) return EDGE_COLOR.attack;
  if (l.stale) return EDGE_COLOR.stale;
  return e.highlighted ? EDGE_COLOR.highlight : EDGE_COLOR.observed;
}

/** Particles on the attack path, on suspicious traffic and on traffic touching the focus. */
export function linkParticles(l: RenderLink, e: EdgeEmphasis, enabled: boolean): number {
  if (!enabled || l.kind !== 'observed' || l.stale) return 0;
  // Flow particles mark the attack path only.
  if (!e.attack.has(l.id)) return 0;
  return e.highlighted && !e.highlighted.has(l.id) ? 0 : 4;
}

export function linkParticleColor(l: RenderLink, attack: ReadonlySet<string>): string {
  if (attack.has(l.id)) return '#fca5a5';
  return l.suspicious ? '#fcd34d' : '#7dd3fc';
}

export function linkParticleSpeed(l: RenderLink): number {
  return 0.004 + Math.min(0.012, Math.log10(1 + l.packetCount) * 0.003);
}

export function linkParticleWidth(l: RenderLink): number {
  void l;
  return 1.4;
}

/** Arrowheads only on the attack path (traffic direction). */
export function linkArrowLength(l: RenderLink, attack: ReadonlySet<string>): number {
  return attack.has(l.id) ? 4 : 0;
}

// ── Dashed tube + arrowhead for predicted progression ──────────────────────

const MAX_DASHES = 48;
const DASH = 5, GAP = 3.5;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

export function createDashedLink(l: RenderLink): THREE.Object3D | null {
  if (l.kind !== 'predicted') return null;            // null → library default link
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: EDGE_COLOR.predicted, transparent: true, opacity: 0.95 });
  const dashGeo = new THREE.CylinderGeometry(0.4, 0.4, DASH, 8, 1, true);
  for (let i = 0; i < MAX_DASHES; i++) {
    const m = new THREE.Mesh(dashGeo, mat);
    m.visible = false;
    group.add(m);
  }
  const head = new THREE.Mesh(new THREE.ConeGeometry(1.7, 5, 14), mat);
  head.name = 'head';
  group.add(head);
  group.userData.predicted = true;
  return group;
}

type Coords = { x: number; y: number; z: number };
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), dir = new THREE.Vector3();

/** Position update for the custom dashed tube; returns false for library-drawn links. */
export function updateDashedLink(obj: THREE.Object3D, coords: { start: Coords; end: Coords }, l: RenderLink, targetRadius = 9): boolean {
  if (l.kind !== 'predicted' || !obj.userData.predicted) return false;
  tmpA.set(coords.start.x, coords.start.y, coords.start.z);
  tmpB.set(coords.end.x, coords.end.y, coords.end.z);
  dir.subVectors(tmpB, tmpA);
  const fullLen = dir.length();
  if (fullLen < 1e-3) return true;
  dir.divideScalar(fullLen);
  const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir);
  const len = Math.max(0, fullLen - targetRadius - 7);   // stop short of the target, leave room for the head
  const dashes = obj.children.filter(c => c.name !== 'head');
  const n = Math.min(MAX_DASHES, Math.floor(len / (DASH + GAP)));
  dashes.forEach((m, i) => {
    m.visible = i < n;
    if (!m.visible) return;
    const d = i * (DASH + GAP) + DASH / 2;
    m.position.copy(tmpA).addScaledVector(dir, d);
    m.quaternion.copy(q);
  });
  const head = obj.getObjectByName('head');
  if (head) {
    head.position.copy(tmpA).addScaledVector(dir, len + 3.5);
    head.quaternion.copy(q);
  }
  return true;
}
