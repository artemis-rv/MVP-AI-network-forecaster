// NEXTRACE AI — Entity graph node geometry and materials (Three.js).
// Each node object owns its geometry/materials: three-forcegraph disposes a node's object tree when
// the node leaves the data, and the whole scene on unmount, so nothing here is shared or leaked.
//
// Encoding (only from real data):
//   kind   → body shape + colour
//   role   → (forecast suspicious / victim / next) role-coloured double ring + larger body + badge
//   threat → thin amber/red ring, for hosts without a forecast role
//   label  → IP (or group name) with role badge / kind, created lazily by the label pass

import * as THREE from 'three';
import type { RenderNode } from './clusters.ts';
import { KIND_COLOR, KIND_LABEL, ROLE_COLOR, ROLE_LABEL, THREAT_COLOR } from './palette.ts';
import { createRingSprite, createScreenLabel, updateScreenLabel, type LabelSpec, type ScreenSprite } from './textSprite.ts';

export type NodeVisualState = 'normal' | 'dim' | 'focus';
type Role = NonNullable<NonNullable<RenderNode['entity']>['role']>;

interface NodeParts {
  body: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  marker: THREE.Sprite | null;          // role ring or threat ring
  markerKey: string;
  ring: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial> | null;   // selection
  label: ScreenSprite | null;
  radius: number;
  isCluster: boolean;
}

function clusterRadius(memberCount: number): number {
  return 6 + 3 * Math.sqrt(Math.max(1, memberCount));
}

function bodyGeometry(node: RenderNode): { geo: THREE.BufferGeometry; radius: number } {
  switch (node.kind) {
    case 'workstation':    return { geo: new THREE.BoxGeometry(7, 5, 7), radius: 6 };
    case 'server':         return { geo: new THREE.BoxGeometry(6, 12, 6), radius: 7 };
    case 'infrastructure': return { geo: new THREE.CylinderGeometry(6.5, 6.5, 2.6, 24), radius: 7 };
    case 'external':       return { geo: new THREE.IcosahedronGeometry(5.5, 0), radius: 6 };
    case 'cluster': {
      const r = clusterRadius(node.memberCount);
      return { geo: new THREE.SphereGeometry(r, 24, 16), radius: r };
    }
    default:               return { geo: new THREE.OctahedronGeometry(5.5, 0), radius: 6 };
  }
}

const roleOf = (node: RenderNode): Role | null => node.entity?.role ?? null;

/** Label content for a node — plain strings from the (sanitised) model. */
export function nodeLabelSpec(node: RenderNode): LabelSpec {
  if (node.kind === 'cluster') {
    return { title: node.label, subtitle: `${node.memberCount} host${node.memberCount === 1 ? '' : 's'} · group`, accent: 'rgba(148,163,184,0.6)' };
  }
  const role = roleOf(node);
  const kind = KIND_LABEL[node.kind];
  const threat = node.threat === 'high' ? ' · high risk' : node.threat === 'suspicious' ? ' · suspicious' : '';
  return {
    title: node.entity?.ip ?? node.label,
    mono: true,
    badge: role ? { text: ROLE_LABEL[role].toUpperCase(), color: ROLE_COLOR[role] } : null,
    subtitle: role ? kind : `${kind}${threat}`,
    accent: role ? ROLE_COLOR[role] : node.threat !== 'none' ? THREAT_COLOR[node.threat] : undefined,
  };
}

function markerKeyOf(node: RenderNode): string {
  const role = roleOf(node);
  return role ? `role:${role}` : node.threat !== 'none' ? `threat:${node.threat}` : '';
}

function makeMarker(key: string, radius: number): THREE.Sprite | null {
  if (!key) return null;
  const [type, value] = key.split(':');
  if (type === 'role') {
    // Bold role-coloured ring with a soft fill: reads as "this is the attacker / victim / next" from any angle.
    return createRingSprite(ROLE_COLOR[value as Role], { worldRadius: radius + 6, thickness: 16, fill: 0.14 });
  }
  return createRingSprite(THREAT_COLOR[value as 'suspicious' | 'high'], { worldRadius: radius + 4, thickness: 7, opacity: 0.85 });
}

export function createNodeObject(node: RenderNode): THREE.Object3D {
  const group = new THREE.Group();
  const { geo, radius } = bodyGeometry(node);
  const isCluster = node.kind === 'cluster';
  const color = new THREE.Color(KIND_COLOR[node.kind]);
  const body = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
    color, emissive: color.clone().multiplyScalar(0.3), transparent: true, opacity: isCluster ? 0.4 : 1,
  }));
  group.add(body);
  const parts: NodeParts = { body, marker: null, markerKey: '', ring: null, label: null, radius, isCluster };
  group.userData.parts = parts;
  syncNode(group, node);
  return group;
}

function partsOf(obj: THREE.Object3D | undefined): NodeParts | null {
  return (obj?.userData?.parts as NodeParts | undefined) ?? null;
}

export function nodeRadius(obj: THREE.Object3D | undefined): number {
  const p = partsOf(obj);
  return p ? p.radius * p.body.scale.x : 6;
}

function disposeMesh(group: THREE.Object3D, mesh: THREE.Mesh | THREE.Sprite) {
  group.remove(mesh);
  mesh.geometry.dispose();
  (mesh.material as THREE.Material).dispose();
}

/** Keep role/threat marker, body size and label text in step with live data. */
export function syncNode(obj: THREE.Object3D, node: RenderNode) {
  const p = partsOf(obj);
  if (!p) return;
  const key = markerKeyOf(node);
  if (key !== p.markerKey) {
    if (p.marker) { disposeMesh(obj, p.marker); p.marker = null; }
    p.marker = makeMarker(key, p.radius * (roleOf(node) ? 1.3 : 1));
    if (p.marker) { p.marker.renderOrder = 5; obj.add(p.marker); }
    p.markerKey = key;
    p.body.scale.setScalar(roleOf(node) ? 1.3 : 1);
  }
  if (p.label) updateScreenLabel(p.label, nodeLabelSpec(node));
}

/** Labels are created on demand (only for nodes the label pass wants to show) to bound texture memory. */
export function ensureLabel(obj: THREE.Object3D | undefined, node: RenderNode): ScreenSprite | null {
  const p = partsOf(obj);
  if (!obj || !p) return null;
  if (!p.label) {
    p.label = createScreenLabel(nodeLabelSpec(node));
    obj.add(p.label);
  }
  return p.label;
}

export function labelOf(obj: THREE.Object3D | undefined): ScreenSprite | null {
  return partsOf(obj)?.label ?? null;
}

/** Highlight state: focus (selected / hovered / neighbour), dim (unrelated to the focus) or normal. */
export function applyNodeState(obj: THREE.Object3D | undefined, state: NodeVisualState, selected: boolean, bloom: boolean) {
  const p = partsOf(obj);
  if (!obj || !p) return;
  const dim = state === 'dim';
  p.body.material.opacity = dim ? 0.15 : p.isCluster ? 0.4 : 1;
  p.body.material.emissiveIntensity = state === 'focus' ? 1.8 : 1;
  if (p.marker) (p.marker.material as THREE.SpriteMaterial).opacity = dim ? 0.15 : 1;
  if (p.label) (p.label.material as THREE.SpriteMaterial).opacity = dim ? 0.35 : 1;

  if (selected && !p.ring) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#e2e8f0').multiplyScalar(bloom ? 1.3 : 1), toneMapped: false });
    p.ring = new THREE.Mesh(new THREE.TorusGeometry(p.radius * p.body.scale.x + 9, 0.45, 6, 64), mat);
    obj.add(p.ring);
  } else if (!selected && p.ring) {
    disposeMesh(obj, p.ring);
    p.ring = null;
  }
}

/** Slow spin on the selection ring; called from the render loop. */
export function animateSelection(obj: THREE.Object3D | undefined, t: number) {
  const ring = partsOf(obj)?.ring;
  if (ring) { ring.rotation.x = Math.PI / 2 + Math.sin(t / 900) * 0.35; ring.rotation.z = t / 1400; }
}
