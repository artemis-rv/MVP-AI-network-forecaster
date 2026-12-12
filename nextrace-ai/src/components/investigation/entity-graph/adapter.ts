// NEXTRACE AI — Entity graph data adapter.
// Pure and framework-free: maps the live store's LiveNode / LiveEdge records into a GraphModel.
// Records are treated as untrusted (validated, length-limited, never rendered as HTML). Nothing is
// invented: a kind or group the data does not support becomes 'unknown'.

import type { DeviceType,
  AdapterInput, ClusterScope, EdgeKind, EntityKind, GraphCluster, GraphEdge, GraphEntity, GraphModel,
  RiskLevel, SourceClassification, ThreatLevel,
} from './types.ts';

const MAX_TEXT = 120;
const CLASSIFICATIONS = new Set(['internal', 'suspicious', 'server', 'external']);
const RISKS = new Set(['High', 'Medium', 'Low']);

export const EXTERNAL_CLUSTER = 'external';
export const UNKNOWN_CLUSTER = 'unknown';

function text(v: unknown, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  // Strip control characters; labels are display text only.
  let clean = '';
  for (const ch of v) { const c = ch.charCodeAt(0); if (c >= 32 && c !== 127) clean += ch; }
  clean = clean.trim();
  return clean.length > MAX_TEXT ? clean.slice(0, MAX_TEXT - 1) + '…' : clean;
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

// ── IP helpers ────────────────────────────────────────────────────────────────

function ipv4Octets(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every(x => x <= 255) ? o : null;
}

/** Same private ranges the live store uses to call a host internal. */
export function isPrivateIpv4(ip: string): boolean {
  const o = ipv4Octets(ip);
  if (!o) return false;
  return o[0] === 10 || (o[0] === 192 && o[1] === 168) || (o[0] === 172 && o[1] >= 16 && o[1] <= 31);
}

function isIpv6(ip: string): boolean {
  return ip.includes(':') && /^[0-9a-f:.]+$/i.test(ip);
}

function isPrivateIpv6(ip: string): boolean {
  const l = ip.toLowerCase();
  return l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l === '::1';
}

/**
 * Logical group for an address: internal /24 (IPv4) or /64 (IPv6), one shared "external" group,
 * or "unknown". This is address-prefix grouping, not verified subnet or physical topology.
 */
export function logicalCluster(ip: string, classification: SourceClassification): { id: string; scope: ClusterScope } {
  const o = ipv4Octets(ip);
  if (o) {
    if (isPrivateIpv4(ip)) return { id: `${o[0]}.${o[1]}.${o[2]}.0/24`, scope: 'internal' };
    return { id: EXTERNAL_CLUSTER, scope: 'external' };
  }
  if (isIpv6(ip)) {
    if (isPrivateIpv6(ip)) {
      const hextets = ip.toLowerCase().split(':').filter(Boolean).slice(0, 4);
      return { id: `${hextets.join(':')}::/64`, scope: 'internal' };
    }
    return { id: EXTERNAL_CLUSTER, scope: 'external' };
  }
  if (classification === 'external') return { id: EXTERNAL_CLUSTER, scope: 'external' };
  return { id: UNKNOWN_CLUSTER, scope: 'unknown' };
}

// ── Kind ──────────────────────────────────────────────────────────────────────

const INFRA_RE = /\b(router|gateway|firewall|switch)\b/i;
const SERVER_RE = /\b(server|controller|dc\d*|file server|database|db)\b/i;
const WORKSTATION_RE = /\b(workstation|desktop|laptop|endpoint)\b/i;

/**
 * Kind from the live store's own classification. Router/gateway is used only when the host label
 * says so (e.g. a role supplied by the session); it is never inferred from an address.
 */
export function entityKind(ip: string, label: string, classification: SourceClassification): EntityKind {
  if (INFRA_RE.test(label)) return 'infrastructure';
  switch (classification) {
    case 'server': return 'server';
    case 'internal': return 'workstation';
    case 'external': return 'external';
    case 'suspicious': {
      // "Suspicious" is a behaviour flag; recover the device kind from what the record says.
      const o = ipv4Octets(ip);
      if ((o && !isPrivateIpv4(ip)) || (isIpv6(ip) && !isPrivateIpv6(ip)) || /\bexternal\b/i.test(label)) return 'external';
      if (SERVER_RE.test(label)) return 'server';
      if (WORKSTATION_RE.test(label)) return 'workstation';
      return 'unknown';
    }
    default: return 'unknown';
  }
}

/** Device symbol for a kind: router only when the record names one; no evidence → 'unknown'. */
export function deviceTypeOf(kind: EntityKind): DeviceType {
  switch (kind) {
    case 'server': return 'server';
    case 'workstation': return 'workstation';
    case 'infrastructure': return 'router';
    case 'external': return 'external';
    default: return 'unknown';
  }
}

function threatOf(classification: SourceClassification, risk: RiskLevel | null): ThreatLevel {
  if (risk === 'High') return 'high';
  if (classification === 'suspicious' || risk === 'Medium') return 'suspicious';
  return 'none';
}

const THREAT_RANK: Record<ThreatLevel, number> = { none: 0, suspicious: 1, high: 2 };
export function maxThreat(a: ThreatLevel, b: ThreatLevel): ThreatLevel {
  return THREAT_RANK[a] >= THREAT_RANK[b] ? a : b;
}

// ── Adapter ───────────────────────────────────────────────────────────────────

export function buildGraphModel(input: AdapterInput): GraphModel {
  const entities: GraphEntity[] = [];
  const byId = new Map<string, GraphEntity>();
  const byIp = new Map<string, GraphEntity>();
  const clusters = new Map<string, GraphCluster>();
  let droppedNodes = 0;
  let droppedEdges = 0;

  const roleOf = (ip: string): GraphEntity['role'] => {
    const r = input.roles;
    if (!r) return null;
    if (r.victim === ip) return 'victim';
    if (r.next === ip) return 'next';
    if (r.suspicious === ip) return 'suspicious';
    return null;
  };

  for (const raw of input.nodes ?? []) {
    if (!raw || typeof raw !== 'object') { droppedNodes++; continue; }
    const rec = raw as Record<string, unknown>;
    const id = text(rec.id);
    const ip = text(rec.ip) || id;
    if (!id || !ip || byId.has(id)) { droppedNodes++; continue; }
    const classification: SourceClassification =
      typeof rec.type === 'string' && CLASSIFICATIONS.has(rec.type) ? (rec.type as SourceClassification) : 'unknown';
    const label = text(rec.label, '');
    const riskRaw = input.riskByIp?.[ip];
    const risk = typeof riskRaw === 'string' && RISKS.has(riskRaw) ? riskRaw : null;
    const group = logicalCluster(ip, classification);
    const kind = entityKind(ip, label, classification);

    const e: GraphEntity = {
      id, ip, label,
      kind,
      deviceType: deviceTypeOf(kind),
      classification,
      threat: threatOf(classification, risk),
      risk,
      role: roleOf(ip),
      clusterId: group.id,
    };
    entities.push(e);
    byId.set(id, e);
    if (!byIp.has(ip)) byIp.set(ip, e);

    const c = clusters.get(group.id);
    if (c) {
      c.memberIds.push(id);
      c.threat = maxThreat(c.threat, e.threat);
    } else {
      clusters.set(group.id, {
        id: group.id,
        label: group.scope === 'internal' ? group.id : group.scope === 'external' ? 'External (internet)' : 'Unknown addresses',
        scope: group.scope,
        memberIds: [id],
        threat: e.threat,
      });
    }
  }

  const edges: GraphEdge[] = [];
  const edgeIds = new Set<string>();
  const resolve = (ref: string): string | null => (byId.has(ref) ? ref : byIp.get(ref)?.id ?? null);

  for (const raw of input.edges ?? []) {
    if (!raw || typeof raw !== 'object') { droppedEdges++; continue; }
    const rec = raw as Record<string, unknown>;
    const source = resolve(text(rec.from));
    const target = resolve(text(rec.to));
    if (!source || !target) { droppedEdges++; continue; }
    const id = text(rec.id) || `${source}->${target}`;
    if (edgeIds.has(id)) { droppedEdges++; continue; }
    edgeIds.add(id);
    edges.push({
      id, source, target, kind: 'observed',
      protocol: text(rec.label, '—'),
      suspicious: rec.suspicious === true,
      packetCount: count(rec.packetCount),
      bytes: count(rec.bytes),
      lastSeen: text(rec.lastSeen) || null,
    });
  }

  const addDerived = (kind: EdgeKind, fromRef: string, toRef: string, note: string) => {
    const source = resolve(fromRef);
    const target = resolve(toRef);
    if (!source || !target || source === target) return;
    const id = `${kind}:${source}->${target}`;
    if (edgeIds.has(id)) return;
    edgeIds.add(id);
    edges.push({ id, source, target, kind, protocol: '—', suspicious: false, packetCount: 0, bytes: 0, lastSeen: null, note });
  };

  // Forecast progression: the forecast's victim → its predicted next target (real forecast output).
  if (input.roles?.victim && input.roles.next) addDerived('predicted', input.roles.victim, input.roles.next, 'Forecast: next target');
  for (const f of input.overlays?.forecast ?? []) {
    addDerived('predicted', f.from, f.to, f.stage ? `Forecast: ${text(f.stage)}` : 'Forecast');
  }
  for (const r of input.overlays?.inferred ?? []) addDerived('inferred', r.from, r.to, text(r.reason, 'Inferred'));
  for (const m of input.overlays?.mitigations ?? []) addDerived('mitigated', m.from, m.to, `Blocked: ${text(m.rule, 'rule')}`);

  return { entities, edges, clusters: [...clusters.values()], dropped: { nodes: droppedNodes, edges: droppedEdges } };
}

/** Neighbour index over a model's edges (ids of adjacent entities and the connecting edge ids). */
export function neighbourIndex(edges: readonly GraphEdge[]): Map<string, { nodes: Set<string>; edges: Set<string> }> {
  const idx = new Map<string, { nodes: Set<string>; edges: Set<string> }>();
  const at = (id: string) => {
    let v = idx.get(id);
    if (!v) { v = { nodes: new Set(), edges: new Set() }; idx.set(id, v); }
    return v;
  };
  for (const e of edges) {
    at(e.source).nodes.add(e.target); at(e.source).edges.add(e.id);
    at(e.target).nodes.add(e.source); at(e.target).edges.add(e.id);
  }
  return idx;
}
