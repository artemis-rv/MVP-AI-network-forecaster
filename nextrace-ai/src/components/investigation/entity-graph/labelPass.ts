// NEXTRACE AI — Text overlay for the 3D graph: logical-group zones, node labels and edge labels.
// Everything is positioned in screen space each pass and decluttered so labels never overlap;
// higher-priority labels (focus, forecast roles, findings) win. Zones are address-prefix groups,
// drawn as translucent camera-facing discs — not verified subnets or physical topology.

import * as THREE from 'three';
import type { RenderLink, RenderNode } from './clusters.ts';
import type { GraphCluster } from './types.ts';
import { EDGE_COLOR, EDGE_LABEL, ROLE_COLOR } from './palette.ts';

const ZONE_OUTLINE = '#64748b';
import { declutter, edgeLabelText, nodeLabelPriority, zoneBounds, type LabelBox, type Vec3 } from './overlayLayout.ts';
import { createRingSprite, createScreenLabel, placeScreenLabel, updateScreenLabel, type LabelSpec, type ScreenSprite } from './textSprite.ts';
import { endpointId } from './edgeStyle.ts';
import { ensureLabel, labelOf, nodeRadius } from './geometry.ts';

const threeObjOf = (n: RenderNode) => (n as RenderNode & { __threeObj?: THREE.Object3D }).__threeObj;

interface Zone { disc: THREE.Sprite; label: ScreenSprite; scope: GraphCluster['scope'] }

export interface LabelPassInput {
  camera: THREE.PerspectiveCamera;
  width: number;
  height: number;
  nodes: readonly RenderNode[];
  links: readonly RenderLink[];
  clusters: readonly GraphCluster[];
  selectedId: string | null;
  hoverId: string | null;
  highlight: { nodes: ReadonlySet<string>; links: ReadonlySet<string> } | null;
  attack: ReadonlySet<string>;
  maxNodeLabels: number;
  maxEdgeLabels: number;
  showEdgeLabels: boolean;
  showZones: boolean;
  /** Screen rects (relative to the canvas) covered by toolbar / panels. */
  reserved: { x: number; y: number; w: number; h: number }[];
}

const v = new THREE.Vector3();

export class LabelLayer {
  readonly group = new THREE.Group();
  private zones = new Map<string, Zone>();
  private edgeLabels = new Map<string, ScreenSprite>();
  /** Spheres covering every visible node (with its label) and zone, from the last pass (used by "fit"). */
  extents: { center: Vec3; radius: number }[] = [];

  constructor(scene: THREE.Scene) {
    this.group.name = 'entity-graph-overlay';
    scene.add(this.group);
  }

  private zone(c: GraphCluster): Zone {
    let z = this.zones.get(c.id);
    if (!z) {
      // Neutral outline only: groups are context, colour is reserved for the forecast path.
      const disc = createRingSprite(ZONE_OUTLINE, { worldRadius: 1, thickness: 2, dashed: true, fill: 0, opacity: 0.45 });
      disc.renderOrder = -10;
      const label = createScreenLabel(zoneSpec(c, 0));
      this.group.add(disc, label);
      z = { disc, label, scope: c.scope };
      this.zones.set(c.id, z);
    }
    return z;
  }

  private edgeLabel(id: string, spec: LabelSpec): ScreenSprite {
    let s = this.edgeLabels.get(id);
    if (!s) {
      s = createScreenLabel(spec);
      this.group.add(s);
      this.edgeLabels.set(id, s);
    } else {
      updateScreenLabel(s, spec);
    }
    return s;
  }

  private drop(map: Map<string, ScreenSprite | Zone>, keep: Set<string>) {
    for (const [id, item] of map) {
      if (keep.has(id)) continue;
      for (const o of 'disc' in item ? [item.disc, item.label] : [item]) {
        this.group.remove(o);
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
      map.delete(id);
    }
  }

  run(input: LabelPassInput) {
    const { camera, width: w, height: h } = input;
    if (w <= 0 || h <= 0) return;
    camera.updateMatrixWorld();
    const p11 = camera.projectionMatrix.elements[5];
    const pxPerUnitAt = (pos: THREE.Vector3) => (p11 * h) / 2 / Math.max(1e-3, camera.position.distanceTo(pos));
    const project = (x: number, y: number, z: number) => {
      v.set(x, y, z).project(camera);
      if (v.z > 1 || v.z < -1) return null;
      return { sx: ((v.x + 1) / 2) * w, sy: ((1 - v.y) / 2) * h };
    };

    const boxes: LabelBox[] = [];
    const anchors = new Map<string, number>();   // node label id → offset (px) from the node centre
    const sprites = new Map<string, ScreenSprite>();
    const extents: { center: Vec3; radius: number }[] = [];
    const byId = new Map(input.nodes.map(n => [n.id, n]));
    const focus = input.highlight;

    // ── Zones (expanded groups with at least one visible device) ──
    const members = new Map<string, RenderNode[]>();
    if (input.showZones) {
      for (const n of input.nodes) {
        if (n.kind === 'cluster' || n.x === undefined) continue;
        const list = members.get(n.clusterId) ?? [];
        list.push(n);
        members.set(n.clusterId, list);
      }
    }
    const zoneIds = new Set<string>();
    for (const c of input.clusters) {
      const list = members.get(c.id);
      if (!list?.length) continue;
      const b = zoneBounds(list.map(n => ({ x: n.x ?? 0, y: n.y ?? 0, z: n.z ?? 0 })), 14, 18);
      if (!b) continue;
      zoneIds.add(c.id);
      extents.push(b);
      const z = this.zone(c);
      updateScreenLabel(z.label, zoneSpec(c, list.length));
      z.disc.position.set(b.center.x, b.center.y, b.center.z);
      z.disc.scale.set(b.radius * 2, b.radius * 2, 1);
      const dimZone = !!focus && !list.some(n => focus.nodes.has(n.id));
      (z.disc.material as THREE.SpriteMaterial).opacity = dimZone ? 0.25 : 0.75;
      (z.label.material as THREE.SpriteMaterial).opacity = dimZone ? 0.35 : 1;
      z.disc.visible = true;
      // Label sits just above the disc's top edge.
      v.set(b.center.x, b.center.y, b.center.z);
      const rPx = b.radius * pxPerUnitAt(v);
      z.label.position.set(b.center.x, b.center.y, b.center.z);
      placeScreenLabel(z.label, p11, h, rPx + 2, true);
      const pt = project(b.center.x, b.center.y, b.center.z);
      if (pt) {
        const { wPx, hPx } = z.label.userData;
        boxes.push({ id: `z:${c.id}`, x: pt.sx - wPx / 2, y: pt.sy - rPx - 2 - hPx, w: wPx, h: hPx, priority: 350 - (dimZone ? 300 : 0) });
        sprites.set(`z:${c.id}`, z.label);
      }
    }
    this.drop(this.zones as Map<string, Zone>, zoneIds);

    // ── Node labels ──
    const traffic = new Map<string, number>();
    for (const l of input.links) {
      if (l.kind !== 'observed') continue;
      for (const id of [endpointId(l.source), endpointId(l.target)]) traffic.set(id, (traffic.get(id) ?? 0) + l.packetCount);
    }
    const ranked = input.nodes
      .map(n => ({
        n,
        priority: nodeLabelPriority({
          selected: n.id === input.selectedId,
          hovered: n.id === input.hoverId,
          role: n.entity?.role ?? null,
          threat: n.threat,
          isCluster: n.kind === 'cluster',
          inFocus: !!focus?.nodes.has(n.id),
          dimmed: !!focus && !focus.nodes.has(n.id),
          packets: traffic.get(n.id) ?? 0,
        }),
      }))
      .sort((a, b) => b.priority - a.priority);
    ranked.forEach(({ n, priority }, i) => {
      const obj = threeObjOf(n);
      if (!obj || n.x === undefined || n.y === undefined || n.z === undefined) return;
      extents.push({ center: { x: n.x, y: n.y, z: n.z }, radius: nodeRadius(obj) + 14 });   // + room for its label
      if (i >= input.maxNodeLabels) { const l = labelOf(obj); if (l) l.visible = false; return; }
      const pt = project(n.x, n.y, n.z);
      // IP only, unless this host is hovered or selected (then role, kind and finding too).
      const detailed = n.id === input.hoverId || n.id === input.selectedId;
      const label = pt ? ensureLabel(obj, n, detailed) : labelOf(obj);
      if (!label) return;
      if (!pt) { label.visible = false; return; }
      v.set(n.x, n.y, n.z);
      const rPx = nodeRadius(obj) * pxPerUnitAt(v) + (n.entity?.role ? 8 : 4);
      placeScreenLabel(label, p11, h, rPx);
      const { wPx, hPx } = label.userData;
      // Preferred below the node; then above, right, left (see NODE_ANCHORS).
      boxes.push({
        id: `n:${n.id}`, x: pt.sx - wPx / 2, y: pt.sy + rPx, w: wPx, h: hPx, priority,
        alternatives: [
          { x: pt.sx - wPx / 2, y: pt.sy - rPx - hPx },
          { x: pt.sx + rPx, y: pt.sy - hPx / 2 },
          { x: pt.sx - rPx - wPx, y: pt.sy - hPx / 2 },
        ],
      });
      sprites.set(`n:${n.id}`, label);
      anchors.set(`n:${n.id}`, rPx);
    });

    // ── Edge labels (observed protocol + volume; predicted step) ──
    const edgeIds = new Set<string>();
    // Edge labels (protocol · packets) only while a host is hovered or selected — details on demand.
    if (input.showEdgeLabels && focus) {
      const candidates = input.links
        .map(l => {
          const s = byId.get(endpointId(l.source)), t = byId.get(endpointId(l.target));
          if (!s || !t || s.x === undefined || t.x === undefined || l.stale) return null;
          if (focus && !focus.links.has(l.id)) return null;
          const attack = input.attack.has(l.id);
          const priority = (focus?.links.has(l.id) ? 700 : 0) + (attack ? 650 : l.kind === 'predicted' ? 640 : l.suspicious ? 450 : 0)
            + Math.min(99, Math.log10(1 + l.packetCount) * 10);
          return { l, s, t, attack, priority };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => b.priority - a.priority)
        .slice(0, input.maxEdgeLabels);
      for (const { l, s, t, attack, priority } of candidates) {
        const mx = ((s.x ?? 0) + (t.x ?? 0)) / 2, my = ((s.y ?? 0) + (t.y ?? 0)) / 2, mz = ((s.z ?? 0) + (t.z ?? 0)) / 2;
        const pt = project(mx, my, mz);
        if (!pt) continue;
        const spec: LabelSpec = l.kind === 'observed'
          ? { title: edgeLabelText(l.protocols, l.packetCount), compact: true, accent: attack ? EDGE_COLOR.attack : undefined }
          : { title: l.kind === 'predicted' ? 'Predicted next step' : EDGE_LABEL[l.kind], compact: true, accent: l.kind === 'predicted' ? ROLE_COLOR.next : EDGE_COLOR[l.kind] };
        const sprite = this.edgeLabel(l.id, spec);
        sprite.position.set(mx, my, mz);
        placeScreenLabel(sprite, p11, h, 0);
        sprite.center.set(0.5, 0.5);
        const { wPx, hPx } = sprite.userData;
        edgeIds.add(l.id);
        boxes.push({ id: `e:${l.id}`, x: pt.sx - wPx / 2, y: pt.sy - hPx / 2, w: wPx, h: hPx, priority: priority - 150 });
        sprites.set(`e:${l.id}`, sprite);
      }
    }
    for (const [id, s] of this.edgeLabels) if (!edgeIds.has(id)) s.visible = false;
    if (this.edgeLabels.size > input.maxEdgeLabels * 3) this.drop(this.edgeLabels, edgeIds);

    this.extents = extents;
    const chosen = declutter(boxes, { w, h }, 3, input.reserved);
    for (const [id, s] of sprites) {
      const at = chosen.get(id);
      s.visible = at !== undefined;
      const off = anchors.get(id);
      if (at === undefined || off === undefined) continue;
      const { wPx, hPx } = s.userData;
      // Sprite anchor for each position: below, above, right, left of the node.
      if (at === 0) s.center.set(0.5, 1 + off / hPx);
      else if (at === 1) s.center.set(0.5, -off / hPx);
      else if (at === 2) s.center.set(-off / wPx, 0.5);
      else s.center.set(1 + off / wPx, 0.5);
    }
    // Zone discs hide with the graph (they carry no text of their own).
    for (const [id, z] of this.zones) z.disc.visible = zoneIds.has(id);
  }

  dispose() {
    this.drop(this.zones as Map<string, Zone>, new Set());
    this.drop(this.edgeLabels, new Set());
    this.group.parent?.remove(this.group);
  }
}

function zoneSpec(c: GraphCluster, shown: number): LabelSpec {
  const color = ZONE_OUTLINE;
  return {
    title: c.label,
    subtitle: `${shown || c.memberIds.length} host${(shown || c.memberIds.length) === 1 ? '' : 's'} · logical group`,
    accent: color,
    compact: true,
  };
}
