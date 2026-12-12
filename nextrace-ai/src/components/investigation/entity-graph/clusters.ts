// NEXTRACE AI — Entity graph cluster / layout logic.
// Pure: turns a GraphModel plus view options (expanded groups, filters) into render nodes/links,
// keeps render objects stable by id across updates (the force engine mutates them in place), and
// provides a custom cluster-attraction force. No DAG layout — network traffic graphs are cyclic.

import type { EdgeKind, EntityKind, GraphCluster, GraphEntity, GraphModel, ThreatLevel } from './types.ts';
import { maxThreat } from './adapter.ts';
import { PERF } from './perf.ts';

export interface Vec3 { x: number; y: number; z: number }

export interface RenderNode {
  id: string;                      // entity id, or "cluster:<group id>"
  kind: EntityKind | 'cluster';
  threat: ThreatLevel;
  clusterId: string;
  label: string;
  memberCount: number;             // 1 for a device
  entity: GraphEntity | null;
  cluster: GraphCluster | null;
  // Written by the force engine (and the library's own bookkeeping fields).
  x?: number; y?: number; z?: number;
  vx?: number; vy?: number; vz?: number;
  fx?: number; fy?: number; fz?: number;
}

export interface RenderLink {
  id: string;
  source: string | RenderNode;     // the library swaps ids for node objects
  target: string | RenderNode;
  kind: EdgeKind;
  suspicious: boolean;
  packetCount: number;
  bytes: number;
  protocols: string[];
  edgeIds: string[];               // underlying GraphEdge ids (several when aggregated)
  lastSeen: string | null;
  note?: string;
  /** Seen earlier in this session but no longer in the live edge window; kept (dimmed) to avoid layout churn. */
  stale?: boolean;
}

type NodeSpec = Omit<RenderNode, 'x' | 'y' | 'z' | 'vx' | 'vy' | 'vz' | 'fx' | 'fy' | 'fz'>;
type LinkSpec = Omit<RenderLink, 'source' | 'target'> & { source: string; target: string };

export interface ViewOptions {
  expanded: ReadonlySet<string>;
  hiddenKinds?: ReadonlySet<EntityKind>;
  threatsOnly?: boolean;
  maxRenderedNodes?: number;
}

export const clusterNodeId = (clusterId: string) => `cluster:${clusterId}`;

/** Small graphs open fully; large ones start as an organisation overview (all groups collapsed). */
export function defaultExpanded(model: GraphModel): Set<string> {
  if (model.entities.length <= PERF.autoCollapseAbove) return new Set(model.clusters.map(c => c.id));
  return new Set();
}

export function buildRenderSpec(model: GraphModel, opts: ViewOptions): { nodes: NodeSpec[]; links: LinkSpec[] } {
  const expanded = new Set(opts.expanded);
  const cap = opts.maxRenderedNodes ?? PERF.maxRenderedNodes;

  // Bound the device count: collapse the largest expanded groups until under the cap.
  let devices = model.clusters.filter(c => expanded.has(c.id)).reduce((n, c) => n + c.memberIds.length, 0);
  if (devices > cap) {
    for (const c of [...model.clusters].sort((a, b) => b.memberIds.length - a.memberIds.length)) {
      if (devices <= cap) break;
      if (expanded.delete(c.id)) devices -= c.memberIds.length;
    }
  }

  const visible = (e: GraphEntity) =>
    !(opts.hiddenKinds?.has(e.kind)) && (!opts.threatsOnly || e.threat !== 'none' || e.role !== null);

  const nodes: NodeSpec[] = [];
  const endpointOf = new Map<string, string>();   // entity id → rendered node id
  const clusterById = new Map(model.clusters.map(c => [c.id, c]));

  for (const c of model.clusters) {
    if (expanded.has(c.id)) continue;
    if (opts.threatsOnly && c.threat === 'none') continue;
    const id = clusterNodeId(c.id);
    nodes.push({ id, kind: 'cluster', threat: c.threat, clusterId: c.id, label: c.label, memberCount: c.memberIds.length, entity: null, cluster: c });
    for (const m of c.memberIds) endpointOf.set(m, id);
  }
  for (const e of model.entities) {
    if (!expanded.has(e.clusterId) || !visible(e)) continue;
    nodes.push({
      id: e.id, kind: e.kind, threat: e.threat, clusterId: e.clusterId, label: e.label || e.ip,
      memberCount: 1, entity: e, cluster: clusterById.get(e.clusterId) ?? null,
    });
    endpointOf.set(e.id, e.id);
  }

  const links = new Map<string, LinkSpec>();
  for (const edge of model.edges) {
    const a = endpointOf.get(edge.source);
    const b = endpointOf.get(edge.target);
    if (!a || !b || a === b) continue;           // hidden endpoint, or traffic inside a collapsed group
    const id = `${edge.kind}:${a}->${b}`;
    const l = links.get(id);
    if (l) {
      l.packetCount += edge.packetCount;
      l.bytes += edge.bytes;
      l.suspicious ||= edge.suspicious;
      if (!l.protocols.includes(edge.protocol)) l.protocols.push(edge.protocol);
      l.edgeIds.push(edge.id);
      if (edge.lastSeen && (!l.lastSeen || edge.lastSeen > l.lastSeen)) l.lastSeen = edge.lastSeen;
    } else {
      links.set(id, {
        id, source: a, target: b, kind: edge.kind, suspicious: edge.suspicious,
        packetCount: edge.packetCount, bytes: edge.bytes, protocols: [edge.protocol],
        edgeIds: [edge.id], lastSeen: edge.lastSeen, note: edge.note,
      });
    }
  }
  return { nodes, links: [...links.values()] };
}

// ── Anchors and force ─────────────────────────────────────────────────────────

/** Deterministic group positions: internal groups on a ring, unknown below, external off to one side. */
export function clusterAnchors(clusters: readonly GraphCluster[]): Map<string, Vec3> {
  const anchors = new Map<string, Vec3>();
  const internal = clusters.filter(c => c.scope === 'internal').map(c => c.id).sort();
  const ring = internal.length <= 1 ? 0 : 45 + 18 * internal.length;
  internal.forEach((id, i) => {
    const t = (2 * Math.PI * i) / Math.max(1, internal.length);
    anchors.set(id, { x: ring * Math.cos(t), y: (i % 2 ? 1 : -1) * Math.min(40, ring * 0.2), z: ring * Math.sin(t) });
  });
  for (const c of clusters) {
    if (c.scope === 'external') anchors.set(c.id, { x: ring + 110, y: 20, z: 0 });
    else if (c.scope === 'unknown') anchors.set(c.id, { x: -(ring + 90), y: -25, z: 0 });
  }
  return anchors;
}

/** d3-force-3d compatible force pulling each node toward its group anchor. */
export function forceCluster(getAnchors: () => ReadonlyMap<string, Vec3>, strength = 0.12) {
  let nodes: RenderNode[] = [];
  const force = (alpha: number) => {
    const anchors = getAnchors();
    for (const n of nodes) {
      const p = anchors.get(n.clusterId);
      if (!p || n.x === undefined || n.y === undefined || n.z === undefined) continue;
      const k = strength * alpha * (n.kind === 'cluster' ? 2.5 : 1);
      n.vx = (n.vx ?? 0) + (p.x - n.x) * k;
      n.vy = (n.vy ?? 0) + (p.y - n.y) * k;
      n.vz = (n.vz ?? 0) + (p.z - n.z) * k;
    }
  };
  force.initialize = (ns: RenderNode[]) => { nodes = ns; };
  return force;
}

// ── Stable render objects ─────────────────────────────────────────────────────

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export interface RenderCache {
  nodes: Map<string, RenderNode>;
  links: Map<string, RenderLink>;
  structureKey: string;
  nodeKey: string;
}

export const createRenderCache = (): RenderCache => ({ nodes: new Map(), links: new Map(), structureKey: '', nodeKey: '' });

/**
 * Apply a spec to the cache. Existing objects are updated in place (positions kept); new nodes are
 * seeded near their group anchor. `structureChanged` is true only when nodes change or a new link
 * appears — callers hand the library a new graphData object only then, so live counters never
 * restart the simulation. The live store keeps a sliding window of edges, so a link that drops out
 * of the window while both endpoints remain is retained and marked `stale` (it was observed in this
 * session); retained links are dropped at the next node-set change.
 */
export function reconcile(cache: RenderCache, spec: { nodes: NodeSpec[]; links: LinkSpec[] }, anchors: ReadonlyMap<string, Vec3>):
  { nodes: RenderNode[]; links: RenderLink[]; structureChanged: boolean } {
  const nextNodes = new Map<string, RenderNode>();
  for (const s of spec.nodes) {
    const prev = cache.nodes.get(s.id);
    if (prev) {
      Object.assign(prev, s);
      nextNodes.set(s.id, prev);
    } else {
      const a = anchors.get(s.clusterId) ?? { x: 0, y: 0, z: 0 };
      const h = hash(s.id);
      nextNodes.set(s.id, { ...s, x: a.x + ((h & 0xff) / 255 - 0.5) * 40, y: a.y + (((h >> 8) & 0xff) / 255 - 0.5) * 40, z: a.z + (((h >> 16) & 0xff) / 255 - 0.5) * 40 });
    }
  }
  const nodeKey = [...nextNodes.keys()].sort().join('|');
  const sameNodes = nodeKey === cache.nodeKey;

  const nextLinks = new Map<string, RenderLink>();
  let addedLink = false;
  for (const s of spec.links) {
    const prev = cache.links.get(s.id);
    if (prev) {
      const { source: _s, target: _t, ...attrs } = s;
      Object.assign(prev, attrs, { stale: false });
      nextLinks.set(s.id, prev);
    } else {
      nextLinks.set(s.id, { ...s, stale: false });
      addedLink = true;
    }
  }
  if (sameNodes) {
    for (const [id, l] of cache.links) {
      if (!nextLinks.has(id)) { l.stale = true; nextLinks.set(id, l); }
    }
  }

  const structureChanged = !sameNodes || addedLink;
  if (structureChanged) {
    // Fresh link endpoints by id so the library re-resolves them against the reused node objects.
    for (const l of nextLinks.values()) {
      if (typeof l.source !== 'string') l.source = (l.source as RenderNode).id;
      if (typeof l.target !== 'string') l.target = (l.target as RenderNode).id;
    }
  }
  cache.nodes = nextNodes;
  cache.links = nextLinks;
  cache.nodeKey = nodeKey;
  if (structureChanged) cache.structureKey = `${nodeKey}#${[...nextLinks.keys()].sort().join('|')}`;
  return { nodes: [...nextNodes.values()], links: [...nextLinks.values()], structureChanged };
}

/** Highest threat among nodes, used for group summaries. */
export function threatOfNodes(nodes: readonly RenderNode[]): ThreatLevel {
  return nodes.reduce<ThreatLevel>((t, n) => maxThreat(t, n.threat), 'none');
}
