// NEXTRACE AI — Decision logic of the attack-prediction entity graph. Pure: no React / DOM / Three.js.
// Answers three questions from real data only: what stage is this, which host is next, what should be
// investigated now. Hosts, roles and links come from the live store through the adapter; the stage and
// the next host come from the forecast and attackRoles. Nothing is added that the data does not say.

import { buildGraphModel, EXTERNAL_CLUSTER } from './adapter.ts';
import { isUnicastHost } from '../../../lib/hosts.ts';
import { ENTITY_SYMBOLS, SYMBOL_COLOR, symbolKindOf, type SymbolKind, type SymbolShape } from '../../../lib/entitySymbols.ts';
import type { AdapterRoles, ForecastOverlay, GraphEntity, GraphOverlays, RiskLevel } from './types.ts';

/** Most nodes (hosts + groups) drawn at once; anything above is collapsed into address groups. */
export const MAX_VISIBLE = 16;
/** Most nodes drawn in the external zone, which is one narrow column; the others join the External group. */
export const MAX_EXTERNAL = 5;

/** Canvas colours. Host colours are the shared symbol colours (lib/entitySymbols.ts). */
export const COLORS = {
  bg: '#0C0C0C',
  /** The predicted next host, its link, tag and call to action: always yellow. */
  next: SYMBOL_COLOR.next,
  suspicious: SYMBOL_COLOR.suspicious,
  victim: SYMBOL_COLOR.victim,
  internal: SYMBOL_COLOR.internal,
  external: SYMBOL_COLOR.external,
  neutral: '#A3A3A3',
  path: '#E5E5E5',
  text: '#F4F4F4',
  textMuted: '#A3A3A3',
} as const;

/**
 * afterNext: the host the attack would reach after the next one; compromised: a victim of this incident
 * from before the roles moved on (see lib/attackProgression.ts).
 */
export type NodeRole = 'next' | 'afterNext' | 'victim' | 'attacker' | 'compromised' | null;
export type NodeShape = SymbolShape;
export type LinkKind = 'observed' | 'attack' | 'predicted' | 'afterNext' | 'forward';

export interface DecisionNode {
  id: string;
  /** Host address, or the group's address range. */
  ip: string;
  role: NodeRole;
  /** Shared symbol (lib/entitySymbols.ts): decides shape, colour, ring and tag. */
  symbol: SymbolKind;
  shape: NodeShape;
  color: string;
  /** Drawn in the external / internet zone, apart from the internal network. */
  external: boolean;
  /** Second label line: the short role. */
  caption: string;
  device: string;
  packets: number;
  /** For a collapsed group: the addresses inside it. */
  members: string[] | null;
}

export interface DecisionLink {
  id: string;
  source: string;
  target: string;
  kind: LinkKind;
  packets: number;
}

export interface DecisionGraph {
  nodes: DecisionNode[];
  links: DecisionLink[];
  currentId: string | null;
  nextId: string | null;
  /** Host after the predicted next one; only drawn together with a next host. */
  afterNextId: string | null;
  attackerId: string | null;
  /** Node ids from the current host to the selected one; empty when there is no connection. */
  path: string[];
  /** Steps of the path ("a>b") along which traffic was actually seen going that way. */
  pathForward: string[];
}

export interface ForecastLike {
  current_stage: string;
  is_benign: boolean;
}

// ── Forecast facts ────────────────────────────────────────────────────────────

/** The predicted next host, only while a live session forecasts an attack. Otherwise none. */
export function predictedNextHost(
  forecast: ForecastLike | null | undefined, running: boolean, roles: AdapterRoles | null | undefined,
): string | null {
  return running && forecast && !forecast.is_benign && roles?.next ? roles.next : null;
}

/** The host after the predicted next one: only alongside a predicted next host, and never one of the other roles. */
export function predictedAfterNextHost(
  forecast: ForecastLike | null | undefined, running: boolean, roles: AdapterRoles | null | undefined,
): string | null {
  const next = predictedNextHost(forecast, running, roles);
  const after = roles?.afterNext;
  if (!next || !after || !isUnicastHost(after)) return null;
  return [next, roles?.victim, roles?.suspicious].includes(after) ? null : after;
}

export function stageStatus(forecast: ForecastLike | null | undefined, running: boolean): { label: string; stage: string } {
  return {
    label: forecast && !running && forecast.current_stage !== 'No Active Session' ? 'Last stage' : 'Current stage',
    stage: forecast?.current_stage ?? (running ? 'Normal Activity' : 'No Active Session'),
  };
}

/** Plain explanation when there is no predicted host to show; null when there is one. */
export function predictionNotice(
  forecast: ForecastLike | null | undefined, running: boolean, nextIp: string | null, paused = false,
): string | null {
  if (nextIp) return null;
  if (!running) return paused ? 'Session paused. Resume it to predict again.' : 'Session stopped. No live prediction.';
  if (!forecast) return 'Waiting for the first forecast.';
  if (forecast.is_benign) return 'No attack forecast. No next host predicted.';
  return 'No next host can be named from the traffic so far.';
}

// ── Graph ─────────────────────────────────────────────────────────────────────

export interface DecisionInput {
  nodes: readonly unknown[];
  edges: readonly unknown[];
  roles?: AdapterRoles;
  forecast: ForecastLike | null | undefined;
  running: boolean;
  riskByIp?: Readonly<Record<string, RiskLevel>>;
  overlays?: GraphOverlays;
  selectedIp?: string | null;
  /** Ids drawn last time, so live traffic does not keep swapping hosts in and out. */
  previousVisible?: ReadonlySet<string>;
  maxVisible?: number;
  maxExternal?: number;
}

const DEVICE: Record<GraphEntity['kind'], string> = {
  workstation: 'Workstation', server: 'Server', infrastructure: 'Router', external: 'External', unknown: 'Host',
};

/** Where a host is: the live store's own scope for it (address prefix), never guessed. */
function scopeOf(e: GraphEntity): 'internal' | 'external' | 'unknown' {
  if (e.clusterId === EXTERNAL_CLUSTER || e.kind === 'external' || e.classification === 'external') return 'external';
  if (e.kind === 'unknown' && e.clusterId === 'unknown') return 'unknown';
  return 'internal';
}

/** Symbol of a host: its role first, then a suspicious flag, then where it is (lib/entitySymbols.ts). */
function symbolOf(e: GraphEntity, role: NodeRole): SymbolKind {
  return symbolKindOf({ role, flagged: e.classification === 'suspicious', scope: scopeOf(e) });
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Shortest path from → to: along the direction of traffic first, else over any connection. */
export function shortestPath(
  links: readonly { source: string; target: string }[], from: string, to: string,
): string[] {
  if (from === to) return [from];
  for (const directed of [true, false]) {
    const next = new Map<string, string[]>();
    const add = (a: string, b: string) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
    for (const l of links) { add(l.source, l.target); if (!directed) add(l.target, l.source); }
    const prev = new Map<string, string>([[from, from]]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      for (const n of next.get(queue[i]) ?? []) {
        if (prev.has(n)) continue;
        prev.set(n, queue[i]);
        if (n === to) {
          const path = [to];
          while (path[0] !== from) path.unshift(prev.get(path[0])!);
          return path;
        }
        queue.push(n);
      }
    }
  }
  return [];
}

export function buildDecisionGraph(input: DecisionInput): DecisionGraph {
  const nextIp = predictedNextHost(input.forecast, input.running, input.roles);
  const roles: AdapterRoles = {
    suspicious: input.roles?.suspicious ?? null,
    victim: input.roles?.victim ?? null,
    next: nextIp,
  };
  const built = buildGraphModel({ nodes: input.nodes, edges: input.edges, roles, riskByIp: input.riskByIp });
  // Broadcast and multicast addresses are not hosts: they are never drawn, counted or predicted.
  const entities = built.entities.filter(e => isUnicastHost(e.ip));
  const hostIds = new Set(entities.map(e => e.id));
  const model = { ...built, entities, edges: built.edges.filter(e => hostIds.has(e.source) && hostIds.has(e.target)) };
  const byIp = new Map(model.entities.map(e => [e.ip, e]));
  const byId = new Map(model.entities.map(e => [e.id, e]));
  const idOf = (ip: string | null | undefined) => (ip ? byIp.get(ip)?.id ?? null : null);

  const nextId = idOf(roles.next);
  const afterNextIp = predictedAfterNextHost(input.forecast, input.running, input.roles);
  const afterNextId = nextId ? idOf(afterNextIp) : null;
  const victimId = idOf(roles.victim);
  const attackerId = idOf(roles.suspicious);
  // Earlier victims stay marked as compromised (orange, no glow), whatever is predicted now.
  const compromisedIds = new Set((input.roles?.compromised ?? []).map(idOf).filter((id): id is string => !!id));
  const currentId = victimId ?? attackerId;
  const selectedId = idOf(input.selectedIp);

  // A route is only claimed over observed traffic; the predicted hop counts only towards the predicted host itself.
  const observed = model.edges.filter(e => e.kind === 'observed');
  const path = currentId && selectedId ? shortestPath(selectedId === nextId ? model.edges : observed, currentId, selectedId) : [];
  const seen = new Set(observed.map(e => `${e.source}>${e.target}`));
  const pathForward = path.slice(1).map((id, i) => `${path[i]}>${id}`).filter(step => seen.has(step));

  // Forecast hops beyond victim → next. Only ever what the forecaster supplied, and only with a prediction.
  const hops: ForecastOverlay[] = nextId ? input.overlays?.forecast ?? [] : [];
  const forward = hops
    .map(h => [idOf(h.from), idOf(h.to)] as const)
    .filter((h): h is readonly [string, string] => !!h[0] && !!h[1] && h[0] !== h[1] && !(h[0] === victimId && h[1] === nextId));

  // ── Which hosts are drawn ──
  const max = input.maxVisible ?? MAX_VISIBLE;
  const priority = new Set<string>();
  for (const id of [nextId, afterNextId, victimId, attackerId, selectedId, ...compromisedIds, ...path, ...forward.flat()]) if (id) priority.add(id);

  const traffic = new Map<string, number>();
  const nearCurrent = new Set<string>();
  for (const e of model.edges) {
    traffic.set(e.source, (traffic.get(e.source) ?? 0) + e.packetCount);
    traffic.set(e.target, (traffic.get(e.target) ?? 0) + e.packetCount);
    if (e.source === currentId) nearCurrent.add(e.target);
    if (e.target === currentId) nearCurrent.add(e.source);
  }
  // Threat first: a host that turns suspicious is drawn even when the view is already full.
  const rank = (e: GraphEntity) => [
    e.threat === 'none' ? 1 : 0,
    input.previousVisible?.has(e.id) ? 0 : 1,
    nearCurrent.has(e.id) ? 0 : 1,
    -(traffic.get(e.id) ?? 0),
  ];
  const rest = model.entities
    .filter(e => !priority.has(e.id))
    .sort((a, b) => {
      const ra = rank(a), rb = rank(b);
      for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
      return a.ip.localeCompare(b.ip, undefined, { numeric: true });
    });

  const isExternal = (e: GraphEntity) => e.clusterId === EXTERNAL_CLUSTER || e.kind === 'external';
  const groupOf = (e: GraphEntity) => (isExternal(e) ? EXTERNAL_CLUSTER : e.clusterId);
  // The external zone is a single column. An external predicted host takes more of it.
  const next = nextId ? byId.get(nextId) : undefined;
  const externalMax = (input.maxExternal ?? MAX_EXTERNAL) - (next && isExternal(next) ? 1 : 0);
  const externals = model.entities.filter(isExternal).length;
  // Over the limit, one place is kept for the group.
  let externalRoom = (externals > externalMax ? externalMax - 1 : externals)
    - [...priority].filter(id => isExternal(byId.get(id)!)).length;
  const eligible = rest.filter(e => !isExternal(e) || externalRoom-- > 0);

  const shown = new Set(priority);
  if (model.entities.length <= max) {
    for (const e of eligible) shown.add(e.id);
  } else {
    // Add hosts while the hosts plus one node per group still hidden stay within the limit.
    const hiddenPerGroup = new Map<string, number>();
    for (const e of rest) hiddenPerGroup.set(groupOf(e), (hiddenPerGroup.get(groupOf(e)) ?? 0) + 1);
    for (const e of eligible) {
      const key = groupOf(e);
      const left = hiddenPerGroup.get(key)!;
      const groupsAfter = hiddenPerGroup.size - (left === 1 ? 1 : 0);
      if (shown.size + 1 + groupsAfter > max) continue;
      shown.add(e.id);
      if (left === 1) hiddenPerGroup.delete(key); else hiddenPerGroup.set(key, left - 1);
    }
  }

  const groups = new Map<string, GraphEntity[]>();
  for (const e of rest) {
    if (shown.has(e.id)) continue;
    const g = groups.get(groupOf(e));
    if (g) g.push(e); else groups.set(groupOf(e), [e]);
  }
  // Too many address ranges for the space left: keep the largest, merge the others.
  // The external group stays on its own, so external hosts are never filed as internal.
  const room = Math.max(1, max - shown.size);
  let groupList = [...groups.entries()].sort((a, b) =>
    Number(b[0] === EXTERNAL_CLUSTER) - Number(a[0] === EXTERNAL_CLUSTER) || b[1].length - a[1].length || a[0].localeCompare(b[0]));
  if (groupList.length > room) {
    const merged = groupList.slice(room - 1).flatMap(g => g[1]);
    groupList = [...groupList.slice(0, room - 1), ['more', merged]];
  }

  const nodeId = new Map<string, string>(); // entity id → drawn node id
  const nodes: DecisionNode[] = [];
  for (const id of shown) {
    const e = byId.get(id)!;
    const role: NodeRole = id === nextId ? 'next' : id === afterNextId ? 'afterNext' : id === victimId ? 'victim' : id === attackerId ? 'attacker'
      : compromisedIds.has(id) ? 'compromised' : null;
    const symbol = symbolOf(e, role);
    nodeId.set(id, id);
    nodes.push({
      id, ip: e.ip, role, symbol, shape: ENTITY_SYMBOLS[symbol].shape, color: ENTITY_SYMBOLS[symbol].color,
      external: e.clusterId === 'external' || e.kind === 'external',
      // The NEXT / THEN tag names the prediction, so the caption says what the host is.
      caption: symbol === 'victim' ? 'Victim' : symbol === 'suspicious' ? 'Suspicious' : symbol === 'afterNext' ? 'After next'
        : symbol === 'compromised' ? 'Compromised' : DEVICE[e.kind],
      device: DEVICE[e.kind],
      packets: traffic.get(id) ?? 0,
      members: null,
    });
  }
  for (const [cluster, members] of groupList) {
    const id = `group:${cluster}`;
    for (const m of members) nodeId.set(m.id, id);
    const external = members.every(isExternal);
    const flagged = members.filter(m => m.threat !== 'none').length;
    nodes.push({
      id,
      ip: cluster === 'more' ? 'Other ranges' : cluster === 'external' ? 'External' : cluster === 'unknown' ? 'Unknown' : cluster,
      // A group is not a host: neutral grey, square for outside hosts like a single external host.
      role: null, symbol: 'group', shape: external ? 'square' : 'circle',
      color: ENTITY_SYMBOLS.group.color,
      external,
      caption: `${members.length} host${members.length === 1 ? '' : 's'}${flagged ? `, ${flagged} flagged` : ''}`,
      device: 'Group',
      packets: members.reduce((n, m) => n + (traffic.get(m.id) ?? 0), 0),
      members: members.map(m => m.ip),
    });
  }
  // Stable order: the order of the drawn set must not reshuffle as traffic changes.
  nodes.sort((a, b) => a.id.localeCompare(b.id));

  // ── Links: one per pair, the predicted hop replaces any observed link between the same two ──
  const links = new Map<string, DecisionLink>();
  const predictedPair = victimId && nextId ? pairKey(victimId, nextId) : null;
  const afterNextPair = nextId && afterNextId ? pairKey(nextId, afterNextId) : null;
  const attackPair = victimId && attackerId ? pairKey(victimId, attackerId) : null;
  for (const e of model.edges) {
    if (e.kind !== 'observed') continue;
    const a = nodeId.get(e.source), b = nodeId.get(e.target);
    if (!a || !b || a === b) continue;
    const key = pairKey(a, b);
    if (key === predictedPair || key === afterNextPair) continue;
    const have = links.get(key);
    if (have) { have.packets += e.packetCount; continue; }
    const attack = key === attackPair;
    links.set(key, {
      id: key, kind: attack ? 'attack' : 'observed', packets: e.packetCount,
      source: attack ? attackerId! : a,
      target: attack ? victimId! : b,
    });
  }
  const out = [...links.values()].sort((a, b) => a.id.localeCompare(b.id));
  for (const [from, to] of forward) out.push({ id: `forward:${from}>${to}`, source: from, target: to, kind: 'forward', packets: 0 });
  // The weaker second hop, then the predicted hop: drawn last so they sit on top.
  if (afterNextPair) out.push({ id: afterNextPair, source: nextId!, target: afterNextId!, kind: 'afterNext', packets: 0 });
  if (victimId && nextId) out.push({ id: predictedPair!, source: victimId, target: nextId, kind: 'predicted', packets: 0 });

  return { nodes, links: out, currentId, nextId, afterNextId, attackerId, path, pathForward };
}

/** Changes only when something that is drawn changes (not on every packet count). */
export function graphSignature(g: DecisionGraph): string {
  return [
    g.nodes.map(n => `${n.id}:${n.role ?? ''}:${n.symbol}:${n.shape}:${n.caption}:${n.external ? 1 : 0}:${n.color}:${n.members?.join(',') ?? ''}`).join(';'),
    g.links.map(l => `${l.id}:${l.kind}:${l.source}`).join(';'),
    g.path.join('>'),
    g.pathForward.join(';'),
  ].join('#');
}

// ── What to investigate ───────────────────────────────────────────────────────

export interface Investigate { id: string; ip: string; reason: string }

/**
 * One cue: the predicted next host, then the victim, then the suspicious host — skipping the one already open.
 * `current`: the session is live and the forecast reports an attack. Otherwise the roles come from earlier activity.
 */
export function investigateTarget(g: DecisionGraph, selectedIp: string | null | undefined, current = false): Investigate | null {
  const candidates: [string | null, string][] = [
    [g.nextId, 'predicted next host'],
    [g.currentId !== g.attackerId ? g.currentId : null, current ? 'victim of the current activity' : 'target of the last observed activity'],
    [g.attackerId, current ? 'source of the suspicious activity' : 'source of observed suspicious activity'],
  ];
  for (const [id, reason] of candidates) {
    const n = id ? g.nodes.find(x => x.id === id) : undefined;
    if (n && n.ip !== selectedIp) return { id: n.id, ip: n.ip, reason };
  }
  return null;
}

// ── Visual hierarchy ──────────────────────────────────────────────────────────

export const RADIUS = { next: 25, stage: 18, afterNext: 15, other: 12, group: 15 } as const;
/** Opacity of everything outside the hovered host's 1-hop neighbourhood. */
export const DIMMED = 0.17;

export function nodeRadius(n: Pick<DecisionNode, 'role' | 'symbol'>, selected = false): number {
  if (n.role === 'next') return RADIUS.next;
  if (n.role === 'afterNext' || n.role === 'compromised') return selected ? RADIUS.stage : RADIUS.afterNext;
  if (n.role || selected) return RADIUS.stage;
  return n.symbol === 'group' ? RADIUS.group : RADIUS.other;
}

export interface NodeStyle { opacity: number; radius: number; selected: boolean; hovered: boolean }
export interface LinkStyle {
  id: string; source: string; target: string;
  color: string; width: number; opacity: number;
  dashed: boolean; arrow: boolean; glow: boolean; predicted: boolean;
}

/** Colour of the predicted host, which its links and call to action share: always the shared yellow. */
export function nextColorOf(_g?: DecisionGraph): string {
  return COLORS.next;
}

/** The hovered node and everything one link away from it. */
export function neighbourhood(links: readonly DecisionLink[], id: string): Set<string> {
  const out = new Set([id]);
  for (const l of links) {
    if (l.kind === 'forward') continue;
    if (l.source === id) out.add(l.target);
    if (l.target === id) out.add(l.source);
  }
  return out;
}

export function viewStyle(g: DecisionGraph, opts: {
  hoverId?: string | null; selectedIp?: string | null; forwardPreview?: boolean;
}): { nodes: Map<string, NodeStyle>; links: LinkStyle[] } {
  const hover = opts.hoverId && g.nodes.some(n => n.id === opts.hoverId) ? opts.hoverId : null;
  const near = hover ? neighbourhood(g.links, hover) : null;
  const onPath = new Set(g.path);
  const nextColor = nextColorOf(g);

  const nodes = new Map<string, NodeStyle>();
  for (const n of g.nodes) {
    const selected = n.ip === opts.selectedIp;
    const important = !!n.role || selected || onPath.has(n.id);
    // The host after next is a weaker prediction than the next one: drawn a little fainter.
    const base = n.role === 'afterNext' && !selected ? 0.8 : important ? 1 : 0.55;
    nodes.set(n.id, {
      opacity: near ? (near.has(n.id) ? 1 : DIMMED) : base,
      radius: nodeRadius(n, selected),
      selected,
      hovered: n.id === hover,
    });
  }

  const pathStep = new Map<string, [string, string]>();
  for (let i = 1; i < g.path.length; i++) pathStep.set(pairKey(g.path[i - 1], g.path[i]), [g.path[i - 1], g.path[i]]);

  const links: LinkStyle[] = [];
  for (const l of g.links) {
    if (l.kind === 'forward' && !opts.forwardPreview) continue;
    let s: LinkStyle = {
      id: l.id, source: l.source, target: l.target,
      color: COLORS.neutral, width: 1, opacity: 0.22, dashed: false, arrow: false, glow: false, predicted: false,
    };
    const step = l.kind === 'forward' ? undefined : pathStep.get(pairKey(l.source, l.target));
    if (l.kind === 'predicted') s = { ...s, color: nextColor, width: 3, opacity: 1, arrow: true, glow: true, predicted: true };
    else if (l.kind === 'afterNext') s = { ...s, color: nextColor, width: 1.75, opacity: 0.55, dashed: true, arrow: true };
    else if (l.kind === 'forward') s = { ...s, color: nextColor, width: 1.5, opacity: 0.45, dashed: true, arrow: true };
    else if (step) {
      s = { ...s, color: COLORS.path, width: 2, opacity: 0.85 };
      // The attack keeps its own direction (attacker to victim). An observed step is only given an
      // arrow along the path when traffic was seen going that way.
      s = l.kind === 'attack'
        ? { ...s, arrow: true }
        : { ...s, source: step[0], target: step[1], arrow: g.pathForward.includes(`${step[0]}>${step[1]}`) };
    }
    else if (l.kind === 'attack') s = { ...s, color: COLORS.suspicious, width: 1.5, opacity: 0.5, arrow: true };

    if (hover) {
      if (l.source === hover || l.target === hover) {
        if (l.kind === 'observed') s = { ...s, color: COLORS.path, opacity: Math.max(s.opacity, 0.7) };
      } else {
        s = { ...s, opacity: Math.min(s.opacity, DIMMED), glow: false };
      }
    }
    links.push(s);
  }
  return { nodes, links };
}
