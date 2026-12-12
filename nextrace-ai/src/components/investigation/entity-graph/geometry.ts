// NEXTRACE AI — Entity graph node symbols (Three.js).
//
// Each host is drawn as a small low-poly device symbol chosen by its `deviceType` (from real data only):
//   server → rack with slot lines · workstation → open laptop · router → disc with antennas
//   external → wire globe · unknown → plain sphere · collapsed group → translucent sphere
// Forecast roles add an emblem above the device, in the role colour, and tint the device body:
//   suspicious (attacker) → red spiked marker · victim → target rings · next → bobbing arrow
// Findings without a role are not drawn on the node; they are listed in the hover details.
//
// Geometries and materials are built once per (symbol, colour, state) and shared by every node. The
// library disposes a removed node's object tree, so shared resources have a no-op dispose (they are a
// small, bounded set and are freed with the WebGL context).

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RenderNode } from './clusters.ts';
import type { DeviceType } from './types.ts';
import { KIND_COLOR, KIND_LABEL, ROLE_COLOR, ROLE_LABEL, THREAT_COLOR, THREAT_LABEL } from './palette.ts';
import { createScreenLabel, updateScreenLabel, type LabelSpec, type ScreenSprite } from './textSprite.ts';

export type NodeVisualState = 'normal' | 'dim' | 'focus';
type Role = 'suspicious' | 'victim' | 'next';
type Symbol = DeviceType | 'cluster';
type Variant = 'body' | 'accent' | 'emblem' | 'cluster';

interface NodeParts {
  device: THREE.Group;            // device meshes; scaled for roles
  emblem: THREE.Group | null;     // role emblem above the device
  emblemRole: Role | null;
  emblemBaseY: number;
  colourKey: string;              // body colour currently applied
  ring: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial> | null;   // selection
  label: ScreenSprite | null;
  detailed: boolean;              // label shows the full details (hover / selection)
  radius: number;
  top: number;                    // height of the device's top above its centre (unscaled)
  isCluster: boolean;
  state: NodeVisualState;
}

// ── Shared resources ────────────────────────────────────────────────────────
const keep = <T extends { dispose: () => void }>(r: T): T => { r.dispose = () => {}; return r; };

const geoCache = new Map<string, THREE.BufferGeometry>();
function sharedGeo(key: string, build: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) { g = keep(build()); geoCache.set(key, g); }
  return g;
}

const matCache = new Map<string, THREE.MeshLambertMaterial>();
function sharedMat(hex: string, variant: Variant, state: NodeVisualState): THREE.MeshLambertMaterial {
  const key = `${hex}|${variant}|${state}`;
  let m = matCache.get(key);
  if (!m) {
    const base = new THREE.Color(hex);
    const color = variant === 'accent' ? base.clone().lerp(new THREE.Color('#ffffff'), 0.55) : base;
    const glow = variant === 'emblem' ? 0.75 : variant === 'accent' ? 0.6 : 0.3;
    const opacity = state === 'dim' ? 0.15 : variant === 'cluster' ? 0.4 : 1;
    m = keep(new THREE.MeshLambertMaterial({
      color, emissive: color.clone().multiplyScalar(glow), emissiveIntensity: state === 'focus' ? 1.8 : 1,
      transparent: opacity < 1, opacity, depthWrite: opacity === 1,
    }));
    matCache.set(key, m);
  }
  return m;
}

const at = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
};
/** mergeGeometries needs matching attributes: strip to position + normal. */
const merge = (parts: THREE.BufferGeometry[]) => {
  const clean = parts.map(p => {
    const g = p.index ? p.toNonIndexed() : p;
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    return g;
  });
  return mergeGeometries(clean) ?? clean[0];
};

interface SymbolSpec { radius: number; top: number; parts: { geo: THREE.BufferGeometry; variant: Variant }[] }

function symbolSpec(symbol: Symbol): SymbolSpec {
  switch (symbol) {
    case 'server': return {   // rack: body + four lit slots on the front face
      radius: 7, top: 6,
      parts: [
        { variant: 'body', geo: sharedGeo('server.body', () => new THREE.BoxGeometry(7, 12, 6)) },
        { variant: 'accent', geo: sharedGeo('server.slots', () => merge([3.6, 1.2, -1.2, -3.6].map(y => at(new THREE.BoxGeometry(5.6, 0.7, 0.4), 0, y, 3.05)))) },
      ],
    };
    case 'workstation': return {   // open laptop: base + tilted lid, lit screen
      radius: 6.5, top: 4.5,
      parts: [
        { variant: 'body', geo: sharedGeo('laptop.body', () => merge([
          at(new THREE.BoxGeometry(9, 0.8, 6.4), 0, -2.2, 0.4),
          at(new THREE.BoxGeometry(9, 6.2, 0.5), 0, 0.9, -3.0, -0.28),
        ])) },
        { variant: 'accent', geo: sharedGeo('laptop.screen', () => at(new THREE.BoxGeometry(8, 5.1, 0.12), 0, 0.95, -2.68, -0.28)) },
      ],
    };
    case 'router': return {   // disc with two antennas
      radius: 7, top: 6,
      parts: [
        { variant: 'body', geo: sharedGeo('router.body', () => new THREE.CylinderGeometry(6.5, 6.5, 2.4, 20)) },
        { variant: 'accent', geo: sharedGeo('router.antennas', () => merge([-3.8, 3.8].map(x => at(new THREE.CylinderGeometry(0.35, 0.35, 5, 6), x, 3.6, -2.5)))) },
      ],
    };
    case 'external': return {   // globe: low-poly sphere with equator and meridian
      radius: 6, top: 5.8,
      parts: [
        { variant: 'body', geo: sharedGeo('globe.body', () => new THREE.IcosahedronGeometry(5.2, 1)) },
        { variant: 'accent', geo: sharedGeo('globe.lines', () => merge([
          at(new THREE.TorusGeometry(5.45, 0.22, 4, 28), 0, 0, 0, Math.PI / 2),
          at(new THREE.TorusGeometry(5.45, 0.22, 4, 28)),
          at(new THREE.TorusGeometry(5.45, 0.22, 4, 28), 0, 0, 0, 0, Math.PI / 2),
        ])) },
      ],
    };
    case 'cluster': return { radius: 1, top: 1, parts: [{ variant: 'cluster', geo: sharedGeo('cluster', () => new THREE.SphereGeometry(1, 24, 16)) }] };
    default: return { radius: 6, top: 5.5, parts: [{ variant: 'body', geo: sharedGeo('unknown', () => new THREE.SphereGeometry(5.5, 16, 12)) }] };
  }
}

function emblemGeo(role: Role): THREE.BufferGeometry {
  switch (role) {
    case 'suspicious': return sharedGeo('emblem.attacker', () => {   // spiked marker
      const core = new THREE.IcosahedronGeometry(1.9, 0);
      const pos = core.getAttribute('position');
      const dirs = new Map<string, THREE.Vector3>();
      for (let i = 0; i < pos.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(pos, i).normalize();
        dirs.set(v.toArray().map(n => n.toFixed(3)).join(','), v);
      }
      const spikes = [...dirs.values()].map(d => {
        const cone = new THREE.ConeGeometry(0.55, 2.4, 6);
        cone.translate(0, 1.2 + 1.6, 0);
        cone.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d));
        return cone;
      });
      return merge([core, ...spikes]);
    });
    case 'victim': return sharedGeo('emblem.victim', () => merge([   // target: two rings + bullseye
      new THREE.TorusGeometry(3.3, 0.38, 6, 32),
      new THREE.TorusGeometry(1.9, 0.38, 6, 28),
      at(new THREE.CylinderGeometry(0.85, 0.85, 0.5, 16), 0, 0, 0, Math.PI / 2),
    ]));
    case 'next': return sharedGeo('emblem.next', () => merge([   // arrow pointing down at the host
      at(new THREE.ConeGeometry(1.9, 3, 14), 0, -1.5, 0, Math.PI),
      at(new THREE.CylinderGeometry(0.65, 0.65, 3.2, 10), 0, 1.6, 0),
    ]));
  }
}

// ── Node symbol ─────────────────────────────────────────────────────────────
function clusterRadius(memberCount: number): number {
  return 6 + 3 * Math.sqrt(Math.max(1, memberCount));
}

const roleOf = (node: RenderNode): Role | null => node.entity?.role ?? null;
const symbolOf = (node: RenderNode): Symbol => (node.kind === 'cluster' ? 'cluster' : node.entity?.deviceType ?? 'unknown');
const bodyColourOf = (node: RenderNode): string => { const r = roleOf(node); return r ? ROLE_COLOR[r] : KIND_COLOR[node.kind]; };

/**
 * Label content. By default only the IP (or group name); hover / selection adds role, kind and finding.
 * Plain strings from the (sanitised) model.
 */
export function nodeLabelSpec(node: RenderNode, detailed = false): LabelSpec {
  if (node.kind === 'cluster') {
    return detailed
      ? { title: node.label, subtitle: `${node.memberCount} host${node.memberCount === 1 ? '' : 's'} · group`, accent: 'rgba(148,163,184,0.6)' }
      : { title: node.label, compact: true };
  }
  const role = roleOf(node);
  const ip = node.entity?.ip ?? node.label;
  if (!detailed) return { title: ip, mono: true, compact: true, accent: role ? ROLE_COLOR[role] : undefined };
  const finding = node.threat !== 'none' ? ` · ${THREAT_LABEL[node.threat]}` : '';
  return {
    title: ip,
    mono: true,
    badge: role ? { text: ROLE_LABEL[role].toUpperCase(), color: ROLE_COLOR[role] } : null,
    subtitle: `${KIND_LABEL[node.kind]}${finding}`,
    accent: role ? ROLE_COLOR[role] : node.threat !== 'none' ? THREAT_COLOR[node.threat] : undefined,
  };
}

function buildDevice(node: RenderNode, colour: string, state: NodeVisualState): { device: THREE.Group; radius: number; top: number } {
  const symbol = symbolOf(node);
  const spec = symbolSpec(symbol);
  const device = new THREE.Group();
  for (const part of spec.parts) {
    const mesh = new THREE.Mesh(part.geo, sharedMat(colour, part.variant, state));
    mesh.userData.variant = part.variant;
    device.add(mesh);
  }
  if (symbol === 'cluster') {
    const r = clusterRadius(node.memberCount);
    device.children[0].scale.setScalar(r);
    return { device, radius: r, top: r };
  }
  return { device, radius: spec.radius, top: spec.top };
}

export function createNodeObject(node: RenderNode): THREE.Object3D {
  const group = new THREE.Group();
  const colour = bodyColourOf(node);
  const { device, radius, top } = buildDevice(node, colour, 'normal');
  group.add(device);
  const parts: NodeParts = {
    device, emblem: null, emblemRole: null, emblemBaseY: 0, colourKey: colour, ring: null, label: null, detailed: false,
    radius, top, isCluster: node.kind === 'cluster', state: 'normal',
  };
  group.userData.parts = parts;
  syncNode(group, node);
  return group;
}

function partsOf(obj: THREE.Object3D | undefined): NodeParts | null {
  return (obj?.userData?.parts as NodeParts | undefined) ?? null;
}

export function nodeRadius(obj: THREE.Object3D | undefined): number {
  const p = partsOf(obj);
  return p ? p.radius * p.device.scale.x : 6;
}

function applyMaterials(p: NodeParts) {
  const emblemColour = p.emblemRole ? ROLE_COLOR[p.emblemRole] : '';
  for (const child of p.device.children) {
    const mesh = child as THREE.Mesh;
    mesh.material = sharedMat(p.colourKey, mesh.userData.variant as Variant, p.state);
  }
  if (p.emblem) for (const child of p.emblem.children) (child as THREE.Mesh).material = sharedMat(emblemColour, 'emblem', p.state);
}

/** Keep body colour, role emblem, size and label text in step with live data. */
export function syncNode(obj: THREE.Object3D, node: RenderNode) {
  const p = partsOf(obj);
  if (!p) return;
  const role = roleOf(node);
  const colour = bodyColourOf(node);
  let changed = colour !== p.colourKey;
  p.colourKey = colour;
  if (role !== p.emblemRole) {
    if (p.emblem) { obj.remove(p.emblem); p.emblem = null; }
    p.emblemRole = role;
    if (role && !p.isCluster) {
      p.emblem = new THREE.Group();
      p.emblem.add(new THREE.Mesh(emblemGeo(role), sharedMat(ROLE_COLOR[role], 'emblem', p.state)));
      obj.add(p.emblem);
    }
    p.device.scale.setScalar(role ? 1.3 : 1);
    changed = true;
  }
  if (p.emblem) {
    p.emblemBaseY = p.top * p.device.scale.y + 6.5;
    p.emblem.position.y = p.emblemBaseY;
  }
  if (changed) applyMaterials(p);
  if (p.label) updateScreenLabel(p.label, nodeLabelSpec(node, p.detailed));
}

/** Labels are created on demand (only for nodes the label pass shows) to bound texture memory. */
export function ensureLabel(obj: THREE.Object3D | undefined, node: RenderNode, detailed = false): ScreenSprite | null {
  const p = partsOf(obj);
  if (!obj || !p) return null;
  if (!p.label) {
    p.detailed = detailed;
    p.label = createScreenLabel(nodeLabelSpec(node, detailed));
    obj.add(p.label);
  } else if (p.detailed !== detailed) {
    p.detailed = detailed;
    updateScreenLabel(p.label, nodeLabelSpec(node, detailed));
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
  if (state !== p.state) { p.state = state; applyMaterials(p); }
  if (p.label) (p.label.material as THREE.SpriteMaterial).opacity = state === 'dim' ? 0.35 : 1;

  if (selected && !p.ring) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#e2e8f0').multiplyScalar(bloom ? 1.3 : 1), toneMapped: false });
    p.ring = new THREE.Mesh(new THREE.TorusGeometry(p.radius * p.device.scale.x + 9, 0.45, 6, 64), mat);
    obj.add(p.ring);
  } else if (!selected && p.ring) {
    obj.remove(p.ring);
    p.ring.geometry.dispose();
    p.ring.material.dispose();
    p.ring = null;
  }
}

/** Per-frame motion: selection ring spin and role emblems (spin / face the camera / bob). No allocation. */
export function animateNode(obj: THREE.Object3D | undefined, t: number, cameraQuaternion: THREE.Quaternion | null) {
  const p = partsOf(obj);
  if (!p) return;
  if (p.ring) { p.ring.rotation.x = Math.PI / 2 + Math.sin(t / 900) * 0.35; p.ring.rotation.z = t / 1400; }
  const e = p.emblem;
  if (!e) return;
  if (p.emblemRole === 'suspicious') { e.rotation.y = t / 1100; e.rotation.x = t / 2300; }
  else if (p.emblemRole === 'victim') { if (cameraQuaternion) e.quaternion.copy(cameraQuaternion); }
  else if (p.emblemRole === 'next') { e.position.y = p.emblemBaseY + Math.sin(t / 280) * 1.4; e.rotation.y = t / 1600; }
}
